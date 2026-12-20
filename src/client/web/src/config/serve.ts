// serve.ts: local production preview. Serves every app's build and the API on one origin, from deploy.toml:
//   /<app>/*  → build/<app>/<version>/spa/ (its files, else its index.html: SPA routes)
//   /api/*    → deploy.toml dev.http, without the /api prefix (HTTP and WebSockets)
//   /         → the first app;  /<app> → /<app>/;  anything else → 404
// Run with `just serve` or `just preview`. On the Pi, Caddy implements these routes.
// In dev there is nothing to serve: each app is its own `vite dev` (`just run`).
import { serveDir, serveFile } from "@std/http/file-server";
import {
	API_PREFIX,
	upstream,
	APPS_DIR,
	type Deploy,
	loadDeploy,
	route,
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
				const to = `${api}${target.path}${url.search}`;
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
	const upstream = new WebSocket(target.replace(/^http/, "ws"), protocols);
	upstream.binaryType = "arraybuffer";
	const waiting: (string | ArrayBufferLike | Blob | ArrayBufferView)[] = [];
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
	upstream.onopen = () => waiting.splice(0).forEach((m) => upstream.send(m));
	socket.onmessage = (e) =>
		upstream.readyState === WebSocket.OPEN
			? upstream.send(e.data)
			: waiting.push(e.data);
	upstream.onmessage = (e) =>
		socket.readyState === WebSocket.OPEN && socket.send(e.data);
	socket.onclose = (e) => close(upstream, e.code, e.reason);
	upstream.onclose = (e) => close(socket, e.code, e.reason);
	socket.onerror = () => close(upstream);
	upstream.onerror = () => close(socket, 1011);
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

/** Each app's current build: build/<app>/<version>/spa/, the version from its deno.json. */
const currentBuilds: Builds = (name) => {
	const manifest = new URL(`${name}/deno.json`, APPS_DIR);
	const { version } = JSON.parse(Deno.readTextFileSync(manifest)) as {
		version: string;
	};
	return new URL(`../../build/${name}/${version}/spa`, APPS_DIR).pathname;
};

if (import.meta.main) {
	const deploy = loadDeploy();
	// Vite's own preview port; per machine, GWA_SERVE_PORT picks another.
	const port = Number(Deno.env.get("GWA_SERVE_PORT") || 4173);
	if (!Number.isInteger(port) || port < 1 || port > 65535)
		throw new Error("GWA_SERVE_PORT must be a port number");
	try {
		Deno.serve(
			{ hostname: "127.0.0.1", port, onListen: () => {} },
			createHandler(deploy, currentBuilds),
		);
	} catch (error) {
		if (!(error instanceof Deno.errors.AddrInUse)) throw error;
		console.error(
			`Port ${port} is in use: stop what runs there, or set GWA_SERVE_PORT.`,
		);
		Deno.exit(1);
	}
	const origin = `http://127.0.0.1:${port}`;
	console.log(`\nGWA serve (production builds): ${origin}/`);
	for (const { name } of deploy.apps) console.log(`  ${origin}/${name}/`);
	console.log(`  ${origin}${API_PREFIX}/*  → ${upstream(deploy.dev)}\n`);
}
