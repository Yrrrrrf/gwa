// gateway.ts: the one origin in front of every app and the server, from deploy.toml:
//   /api/*   → gateway.api, without the /api prefix and without the browser's Origin (server to server)
//   /<app>/* → that app, path unchanged (each app is built with its base, so it expects it)
//   the rest → the home app
//
//   dev [app...]  starts `vite dev` for each app (default: all) and proxies it, live reload included.
//                 An app not started is "offline": the app buttons show it.
//   serve         serves build/<app>/<version>/spa/: production (behind a tunnel that adds TLS),
//                 with SPA fallback and cache headers.
//
// Run through `just run` / `just serve` / `just preview` (they pass the Vite command as GWA_VITE).
import { serveDir, serveFile } from "@std/http/file-server";
import { appBase, APPS_DIR, type Deploy, loadDeploy, route } from "./deploy.ts";

/** How the gateway reaches an app: a running dev server, or a folder of built files. */
export type Upstream = { readonly origin: string } | { readonly dir: string };
export type Upstreams = (name: string) => Upstream | undefined;

// Hashed build files (Vite's assets/, SvelteKit's _app/immutable/) never change: a year of cache.
const HASHED = /^(\/[a-z0-9-]+)?\/(assets|_app\/immutable)\//;

const text = (status: number, body: string, headers: HeadersInit = {}) =>
	new Response(`${body}\n`, {
		status,
		headers: { "Content-Type": "text/plain; charset=utf-8", ...headers },
	});

/** The gateway's request handler: pure routing over `upstreams` and the API at `api`. */
export function createHandler(
	deploy: Deploy,
	upstreams: Upstreams,
	api = deploy.gateway.api,
) {
	return (request: Request): Promise<Response> | Response => {
		const url = new URL(request.url);
		const target = route(deploy, url.pathname);
		if (target.kind === "api")
			return forward(request, `${api}${target.path}${url.search}`, true);

		const base = appBase(deploy, target.name);
		if (`${url.pathname}/` === base)
			return text(308, base, { Location: `${base}${url.search}` });
		const upstream = upstreams(target.name);
		if (!upstream)
			return text(
				502,
				`${target.name} is not running: \`just run ${target.name}\``,
			);
		if ("origin" in upstream)
			return forward(
				request,
				`${upstream.origin}${url.pathname}${url.search}`,
				false,
			);
		return serveBuild(request, upstream.dir, base);
	};
}

/** HTTP or WebSocket, to `target`. */
function forward(
	request: Request,
	target: string,
	toApi: boolean,
): Promise<Response> | Response {
	if (request.headers.get("upgrade")?.toLowerCase() === "websocket")
		return forwardSocket(request, target);
	return forwardHttp(request, target, toApi);
}

async function forwardHttp(
	request: Request,
	target: string,
	toApi: boolean,
): Promise<Response> {
	const headers = new Headers(request.headers);
	const from = new URL(request.url);
	headers.delete("host");
	headers.set("accept-encoding", "identity"); // pass bodies through untouched
	headers.set("x-forwarded-host", from.host);
	headers.set("x-forwarded-proto", from.protocol.slice(0, -1));
	// To the server, the gateway is the caller: same origin for the browser, so no CORS involved.
	if (toApi) headers.delete("origin");
	try {
		const response = await fetch(target, {
			method: request.method,
			headers,
			body: request.body,
			redirect: "manual",
		});
		return new Response(response.body, {
			status: response.status,
			headers: new Headers(response.headers),
		});
	} catch {
		return text(
			502,
			`${toApi ? "the API" : "the app"} at ${new URL(target).origin} is not answering`,
		);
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
	base: string,
): Promise<Response> {
	const options = { fsRoot: dir, urlRoot: base.slice(1, -1), quiet: true };
	let response = await serveDir(request, options);
	if (response.status === 404)
		response = await serveFile(request, `${dir}/index.html`);
	if (response.status === 404) return text(404, "not built: `just build`");
	const pathname = new URL(request.url).pathname;
	response.headers.set(
		"Cache-Control",
		HASHED.test(pathname) ? "public, max-age=31536000, immutable" : "no-cache",
	);
	response.headers.set("X-Content-Type-Options", "nosniff");
	response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
	return response;
}

// ── CLI ──────────────────────────────────────────────────────────────────────

const freePort = () => {
	const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
	const { port } = listener.addr as Deno.NetAddr;
	listener.close();
	return port;
};

/** Prints a child's output line by line, prefixed with its app; drops Vite's own URLs (only the gateway's count). */
async function pipe(name: string, stream: ReadableStream<Uint8Array>) {
	let rest = "";
	for await (const chunk of stream.pipeThrough(new TextDecoderStream())) {
		const lines = (rest + chunk).split("\n");
		rest = lines.pop() ?? "";
		for (const line of lines)
			if (!/Local:|Network:|press h|use --host/.test(line) && line.trim())
				console.log(`[${name}] ${line}`);
	}
}

function startDev(names: readonly string[]) {
	const vite = (Deno.env.get("GWA_VITE") ?? "deno run -A npm:vite")
		.split(" ")
		.filter(Boolean);
	const running = new Map<string, Upstream>();
	const children = names.map((name) => {
		const port = freePort();
		const child = new Deno.Command(vite[0], {
			args: [
				...vite.slice(1),
				"dev",
				"--port",
				String(port),
				"--strictPort",
				"--host",
				"127.0.0.1",
			],
			cwd: new URL(`${name}/`, APPS_DIR),
			stdout: "piped",
			stderr: "piped",
		}).spawn();
		running.set(name, { origin: `http://127.0.0.1:${port}` });
		pipe(name, child.stdout);
		pipe(name, child.stderr);
		child.status.then(({ code }) => {
			running.delete(name);
			console.log(`[${name}] stopped (exit ${code}): it shows as offline`);
		});
		return child;
	});
	return { upstreams: (name: string) => running.get(name), children };
}

/** Each app's current build: build/<app>/<version>/spa/, the version from its deno.json. */
const buildUpstreams: Upstreams = (name) => {
	const { version } = JSON.parse(
		Deno.readTextFileSync(new URL(`${name}/deno.json`, APPS_DIR)),
	) as { version: string };
	return {
		dir: new URL(`../../build/${name}/${version}/spa`, APPS_DIR).pathname,
	};
};

if (import.meta.main) {
	const deploy = loadDeploy();
	const [mode = "dev", ...picked] = Deno.args;
	if (mode !== "dev" && mode !== "serve")
		throw new Error(`usage: gateway.ts dev [app...] | serve`);
	for (const name of picked)
		if (!deploy.apps.includes(name))
			throw new Error(
				`unknown app "${name}" (deploy.toml apps: ${deploy.apps.join(", ")})`,
			);
	// Per machine (like the server's .env): GWA_GATEWAY_PORT and GWA_GATEWAY_API override deploy.toml.
	const port = Number(Deno.env.get("GWA_GATEWAY_PORT") || deploy.gateway.port);
	const api = (Deno.env.get("GWA_GATEWAY_API") || deploy.gateway.api).replace(
		/\/+$/,
		"",
	);
	if (!Number.isInteger(port) || port < 1 || port > 65535)
		throw new Error(`GWA_GATEWAY_PORT must be a port number`);
	if (!URL.canParse(api)) throw new Error(`GWA_GATEWAY_API must be a URL`);

	// Bind first: if the port is taken, nothing has been started yet.
	let upstreams: Upstreams = () => undefined;
	let server: Deno.HttpServer;
	try {
		server = Deno.serve(
			{ hostname: "127.0.0.1", port, onListen: () => {} },
			createHandler(deploy, (name) => upstreams(name), api),
		);
	} catch (error) {
		if (!(error instanceof Deno.errors.AddrInUse)) throw error;
		console.error(
			`Port ${port} is in use (deploy.toml gateway.port): stop what runs there, or set GWA_GATEWAY_PORT.`,
		);
		Deno.exit(1);
	}
	const dev =
		mode === "dev" ? startDev(picked.length ? picked : deploy.apps) : undefined;
	upstreams = dev?.upstreams ?? buildUpstreams;

	const origin = `http://127.0.0.1:${port}`;
	console.log(`\nGWA ${mode}: ${origin}/`);
	for (const name of deploy.apps)
		console.log(
			`  ${origin}${appBase(deploy, name).padEnd(10)} ${name}${dev && !upstreams(name) ? " (not started)" : ""}`,
		);
	console.log(`  ${origin}/api/*     → ${api}\n`);
	const stop = async () => {
		for (const child of dev?.children ?? []) {
			try {
				child.kill("SIGTERM");
			} catch {
				/* already gone */
			}
		}
		await Promise.allSettled(
			(dev?.children ?? []).map((child) => child.status),
		);
		await server.shutdown();
		Deno.exit(0);
	};
	Deno.addSignalListener("SIGINT", stop);
	Deno.addSignalListener("SIGTERM", stop);
}
