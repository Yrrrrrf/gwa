// serve.ts: local production preview. Serves every app's build and the API on one origin, from deploy.toml:
//   /<app>/*  → build/<app>/<version>/[env/]spa/ (its files, else its index.html: SPA routes)
//   /api/*    → local engine by default (`GWA_PREVIEW_API=local`), or public gateway (`GWA_PREVIEW_API=production`)
//   /         → the first app;  /<app> → /<app>/;  /favicon.ico → first app's SVG;  anything else → 404
// Run with `just serve` or `just preview`. On an edge host, Caddy implements these routes.
// In dev there is nothing to serve: each app is its own `vite dev` (`just run`).
import { serveDir, serveFile } from "@std/http/file-server";
import { buildDir, type BuildEnvironment, buildEnvironment } from "./build.ts";
import {
	API_PREFIX,
	appBase,
	appIcon,
	APPS_DIR,
	type Deploy,
	loadDeploy,
	publicOrigin,
	upstream,
} from "./deploy.ts";

/** Where each app's build is: a folder holding its index.html. */
export type Builds = (name: string) => string;

// Hashed build files (Vite's assets/, SvelteKit's _app/immutable/) never change: a year of cache.
const HASHED = /^\/[a-z0-9-]+\/(assets|_app\/immutable)\//;

const text = (status: number, body: string, headers: HeadersInit = {}) =>
	new Response(`${body}\n`, {
		status,
		headers: { "Content-Type": "text/plain; charset=utf-8", ...headers },
	});

/** Join `route()`'s normalized API suffix (`/`, `/ready`) onto either a local origin or public `/api` base. */
export function joinApiUpstream(
	apiBase: string,
	incomingPathname: string,
	strippedPath: string,
	search: string,
): string {
	const base = apiBase.replace(/\/$/, "");
	const bareApi = incomingPathname === API_PREFIX;
	const suffix = bareApi
		? base.endsWith(API_PREFIX)
			? ""
			: "/"
		: strippedPath;
	return `${base}${suffix}${search}`;
}

/** Who answers a production request path. */
export type Route =
	| { readonly kind: "api"; readonly path: string } // the path with /api removed
	| { readonly kind: "app"; readonly name: string }
	| { readonly kind: "redirect"; readonly to: string }
	| { readonly kind: "none" };

export function route(deploy: Deploy, pathname: string): Route {
	if (pathname === API_PREFIX || pathname.startsWith(`${API_PREFIX}/`))
		return { kind: "api", path: pathname.slice(API_PREFIX.length) || "/" };
	if (pathname === "/")
		return { kind: "redirect", to: appBase(deploy.apps[0].name) };
	if (pathname === "/favicon.ico")
		return { kind: "redirect", to: appIcon(deploy.apps[0].name) };
	const [, first = "", ...rest] = pathname.split("/");
	if (!deploy.apps.some((app) => app.name === first)) return { kind: "none" };
	return rest.length
		? { kind: "app", name: first }
		: { kind: "redirect", to: appBase(first) };
}

/** The request handler: pure routing over `builds` and the API at `api`. */
export function createHandler(
	deploy: Deploy,
	builds: Builds,
	api = upstream(deploy.dev),
) {
	return (request: Request): Promise<Response> | Response => {
		const url = new URL(request.url);
		const target = route(deploy, url.pathname);
		switch (target.kind) {
			case "api": {
				const to = joinApiUpstream(api, url.pathname, target.path, url.search);
				return request.headers.get("upgrade")?.toLowerCase() === "websocket"
					? forwardSocket(request, to)
					: forwardHttp(request, to);
			}
			case "redirect":
				return text(308, target.to, { Location: `${target.to}${url.search}` });
			case "app":
				return serveBuild(request, builds(target.name), `/${target.name}`);
			case "none":
				return text(
					404,
					`not found: the apps are ${deploy.apps.map((app) => `/${app.name}/`).join(", ")}`,
				);
		}
	};
}

async function forwardHttp(
	request: Request,
	target: string,
): Promise<Response> {
	const headers = new Headers(request.headers);
	const from = new URL(request.url);
	headers.delete("host");
	headers.set("accept-encoding", "identity"); // pass bodies through untouched
	headers.set("x-forwarded-host", from.host);
	headers.set("x-forwarded-proto", from.protocol.slice(0, -1));
	// Same origin for the browser: the server sees this proxy as the caller, so CORS never applies.
	headers.delete("origin");
	try {
		const response = await fetch(target, {
			method: request.method,
			headers,
			body: request.body,
			redirect: "manual",
			signal: AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]),
		});
		return new Response(response.body, {
			status: response.status,
			headers: response.headers,
		});
	} catch {
		return text(502, `the API at ${new URL(target).origin} is not answering`);
	}
}

/** Joins the browser's socket to a new one at `target`; messages flow both ways until either closes. */
function forwardSocket(request: Request, target: string): Response {
	const protocols = (request.headers.get("sec-websocket-protocol") ?? "")
		.split(",")
		.map((p) => p.trim())
		.filter(Boolean);
	const { socket, response } = Deno.upgradeWebSocket(
		request,
		protocols[0] ? { protocol: protocols[0] } : {},
	);
	const upstreamSocket = new WebSocket(
		target.replace(/^http/, "ws"),
		protocols,
	);
	upstreamSocket.binaryType = "arraybuffer";
	const waiting: (string | ArrayBufferLike | Blob | ArrayBufferView)[] = [];
	const MAX_WAITING = 64;
	// Only 1000 and 3000-4999 may be sent by an endpoint; anything else becomes a normal close.
	const closeCode = (code: number) =>
		code === 1000 || (code >= 3000 && code < 5000) ? code : 1000;
	const close = (ws: WebSocket, code = 1000, reason = "") => {
		if (
			ws.readyState === WebSocket.CONNECTING ||
			ws.readyState === WebSocket.OPEN
		)
			ws.close(closeCode(code), reason);
	};
	upstreamSocket.onopen = () =>
		waiting.splice(0).forEach((m) => upstreamSocket.send(m));
	socket.onmessage = (e) => {
		if (upstreamSocket.readyState === WebSocket.OPEN) {
			upstreamSocket.send(e.data);
		} else if (waiting.length < MAX_WAITING) {
			waiting.push(e.data);
		} else {
			close(socket, 1013, "handshake queue full");
			close(upstreamSocket, 1000);
		}
	};
	upstreamSocket.onmessage = (e) =>
		socket.readyState === WebSocket.OPEN && socket.send(e.data);
	socket.onclose = (e) => close(upstreamSocket, e.code, e.reason);
	upstreamSocket.onclose = (e) => close(socket, e.code, e.reason);
	socket.onerror = () => close(upstreamSocket);
	upstreamSocket.onerror = () => close(socket, 1011);
	return response;
}

/** A built app: its files (@std/http), else its index.html (SPA routes), with the cache rule. */
async function serveBuild(
	request: Request,
	dir: string,
	urlRoot: string,
): Promise<Response> {
	let response = await serveDir(request, {
		fsRoot: dir,
		urlRoot: urlRoot.slice(1),
		quiet: true,
	});
	const pathname = new URL(request.url).pathname;
	// A missing file (/react/old-chunk.js) is a 404, not the page: only routes fall back to it.
	if (
		response.status === 404 &&
		(HASHED.test(pathname) ||
			(/\.[a-z0-9]+$/i.test(pathname) &&
				!request.headers.get("accept")?.includes("text/html")) ||
			pathname === `${urlRoot}/version.json`)
	)
		return text(404, `not found: ${pathname}`);
	if (response.status === 404)
		response = await serveFile(request, `${dir}/index.html`);
	if (response.status === 404)
		return text(404, `${urlRoot.slice(1)} is not built: \`just build\``);
	response.headers.set(
		"Cache-Control",
		HASHED.test(pathname) ? "public, max-age=31536000, immutable" : "no-cache",
	);
	response.headers.set("X-Content-Type-Options", "nosniff");
	response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
	return response;
}

/** Each app's current build for `env` (default `prod`). */
export const buildsFor =
	(env: BuildEnvironment = "prod"): Builds =>
	(name) => {
		const manifest = new URL(`${name}/deno.json`, APPS_DIR);
		const { version } = JSON.parse(Deno.readTextFileSync(manifest)) as {
			version: string;
		};
		return buildDir(name, version, env);
	};

if (import.meta.main) {
	const deploy = loadDeploy();
	const mode = Deno.env.get("GWA_PREVIEW_API") ?? "local";
	if (mode !== "local" && mode !== "production")
		throw new Error(
			`GWA_PREVIEW_API must be local or production (got "${mode}")`,
		);
	const buildEnv = buildEnvironment();
	const api =
		mode === "local"
			? upstream(deploy.dev)
			: `${publicOrigin(deploy)}${API_PREFIX}`;
	// Vite's own preview port; per machine, GWA_SERVE_PORT picks another.
	const port = Number(Deno.env.get("GWA_SERVE_PORT") || 4173);
	if (!Number.isInteger(port) || port < 1 || port > 65535)
		throw new Error("GWA_SERVE_PORT must be a port number");
	try {
		Deno.serve(
			{ hostname: "127.0.0.1", port, onListen: () => {} },
			createHandler(deploy, buildsFor(buildEnv), api),
		);
	} catch (error) {
		if (!(error instanceof Deno.errors.AddrInUse)) throw error;
		console.error(
			`Port ${port} is in use: stop what runs there, or set GWA_SERVE_PORT.`,
		);
		Deno.exit(1);
	}
	const origin = `http://127.0.0.1:${port}`;
	console.log(`\nGWA serve (${buildEnv} builds, ${mode} API): ${origin}/`);
	for (const { name } of deploy.apps) console.log(`  ${origin}/${name}/`);
	console.log(
		`  ${origin}${API_PREFIX}/*  → ${api}${mode === "production" ? "/* (LIVE PRODUCTION WRITES POSSIBLE)" : "/* (local)"}\n`,
	);
}
