import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { type Deploy, parseDeploy } from "./deploy.ts";
import { createHandler, type Upstreams } from "./gateway.ts";

// Real servers on free ports: fake apps and a fake API record what reaches them.
type Seen = {
	path: string;
	origin: string | null;
	body: string;
	method: string;
};

function fakeServer(label: string, seen: Seen[] = []) {
	const server = Deno.serve(
		{ hostname: "127.0.0.1", port: 0, onListen: () => {} },
		async (request) => {
			const url = new URL(request.url);
			if (request.headers.get("upgrade") === "websocket") {
				const { socket, response } = Deno.upgradeWebSocket(request, {
					protocol: "vite-hmr",
				});
				socket.onmessage = (e) => socket.send(`${label} echo ${e.data}`);
				return response;
			}
			seen.push({
				path: `${url.pathname}${url.search}`,
				origin: request.headers.get("origin"),
				body: await request.text(),
				method: request.method,
			});
			return Response.json({ label, path: url.pathname });
		},
	);
	return {
		origin: `http://127.0.0.1:${server.addr.port}`,
		seen,
		close: () => server.shutdown(),
	};
}

const deployWith = (api: string): Deploy =>
	parseDeploy(`domain = "example.com"
host = "shop"
home = "web"
apps = ["web", "admin", "docs"]
[gateway]
port = 5173
api = "${api}"
`);

function gateway(deploy: Deploy, upstreams: Upstreams) {
	const server = Deno.serve(
		{ hostname: "127.0.0.1", port: 0, onListen: () => {} },
		createHandler(deploy, upstreams),
	);
	return {
		origin: `http://127.0.0.1:${server.addr.port}`,
		close: () => server.shutdown(),
	};
}

Deno.test("dev gateway - apps keep their path, /api loses its prefix and the Origin", async () => {
	const api = fakeServer("api");
	const web = fakeServer("web");
	const admin = fakeServer("admin");
	const deploy = deployWith(api.origin);
	const running: Record<string, string> = {
		web: web.origin,
		admin: admin.origin,
	}; // docs not started
	const gw = gateway(deploy, (name) =>
		running[name] ? { origin: running[name] } : undefined,
	);
	try {
		const get = async (path: string, init?: RequestInit) => {
			const response = await fetch(`${gw.origin}${path}`, {
				redirect: "manual",
				...init,
			});
			return {
				status: response.status,
				body: await response.text(),
				location: response.headers.get("location"),
			};
		};
		assertEquals(JSON.parse((await get("/")).body), {
			label: "web",
			path: "/",
		});
		assertEquals(JSON.parse((await get("/admin/users/7?tab=1")).body), {
			label: "admin",
			path: "/admin/users/7",
		});
		assertEquals(admin.seen.at(-1)?.path, "/admin/users/7?tab=1");
		assertEquals(await get("/admin"), {
			status: 308,
			body: "/admin/\n",
			location: "/admin/",
		});

		const offline = await get("/docs/");
		assertEquals(offline.status, 502);
		assertStringIncludes(offline.body, "docs is not running");

		const health = await get("/api/health?deep=1", {
			headers: { Origin: gw.origin },
		});
		assertEquals(JSON.parse(health.body), { label: "api", path: "/health" });
		assertEquals(api.seen.at(-1), {
			path: "/health?deep=1",
			origin: null,
			body: "",
			method: "GET",
		});
		await get("/api/operations/notify/send", {
			method: "POST",
			body: '{"to":"x"}',
		});
		assertEquals(api.seen.at(-1)?.body, '{"to":"x"}');
		assertEquals(api.seen.at(-1)?.method, "POST");
	} finally {
		await Promise.all([gw.close(), api.close(), web.close(), admin.close()]);
	}
});

Deno.test("dev gateway - WebSockets pass through both ways, subprotocol included (live reload, /api/ws)", async () => {
	const api = fakeServer("api");
	const admin = fakeServer("admin");
	const gw = gateway(deployWith(api.origin), (name) =>
		name === "admin" ? { origin: admin.origin } : undefined,
	);
	try {
		for (const [path, label] of [
			["/admin/", "admin"],
			["/api/ws", "api"],
		] as const) {
			const socket = new WebSocket(
				`${gw.origin.replace("http", "ws")}${path}`,
				"vite-hmr",
			);
			const reply = await new Promise<string>((resolve, reject) => {
				socket.onopen = () => socket.send("hi");
				socket.onmessage = (e) => resolve(String(e.data));
				socket.onerror = () => reject(new Error(`socket to ${path} failed`));
			});
			assertEquals([reply, socket.protocol], [`${label} echo hi`, "vite-hmr"]);
			socket.close();
			await new Promise((resolve) => (socket.onclose = resolve));
		}
	} finally {
		await Promise.all([gw.close(), api.close(), admin.close()]);
	}
});

Deno.test("dev gateway - an API that is down is a clear 502, not a hang", async () => {
	const gw = gateway(deployWith("http://127.0.0.1:1"), () => undefined);
	try {
		const response = await fetch(`${gw.origin}/api/health`);
		assertEquals(response.status, 502);
		assertStringIncludes(await response.text(), "the API");
	} finally {
		await gw.close();
	}
});

// ── Production: the gateway serving builds (`just serve`) ──

/** <root>/<app>/: what build/<app>/<version>/spa/ holds (docs is not built). */
function fakeBuilds(): string {
	const root = Deno.makeTempDirSync();
	for (const name of ["web", "admin"]) {
		Deno.mkdirSync(`${root}/${name}/assets`, { recursive: true });
		Deno.writeTextFileSync(
			`${root}/${name}/index.html`,
			`<!doctype html><p>${name}</p>`,
		);
		Deno.writeTextFileSync(
			`${root}/${name}/version.json`,
			JSON.stringify({ name, version: "1.0.0" }),
		);
		Deno.writeTextFileSync(
			`${root}/${name}/assets/app-1a2b.js`,
			`console.log("${name}")`,
		);
	}
	return root;
}

/** What production must do; run against any server in front of `fakeBuilds()` and a fake API. */
async function checkProduction(
	origin: string,
	api: ReturnType<typeof fakeServer>,
) {
	const get = async (path: string) => {
		const response = await fetch(`${origin}${path}`, { redirect: "manual" });
		return {
			status: response.status,
			body: await response.text(),
			headers: response.headers,
		};
	};
	const home = await get("/");
	assertStringIncludes(home.body, "<p>web</p>");
	assertEquals(home.headers.get("cache-control"), "no-cache");
	assertEquals(home.headers.get("x-content-type-options"), "nosniff");
	assertStringIncludes((await get("/deep/link")).body, "<p>web</p>"); // SPA fallback
	assertStringIncludes((await get("/admin/")).body, "<p>admin</p>");
	assertStringIncludes((await get("/admin/users/7")).body, "<p>admin</p>");
	const redirect = await get("/admin");
	assertEquals(
		[redirect.status, redirect.headers.get("location")],
		[308, "/admin/"],
	);
	assertEquals(JSON.parse((await get("/admin/version.json")).body), {
		name: "admin",
		version: "1.0.0",
	});
	const asset = await get("/admin/assets/app-1a2b.js");
	assertStringIncludes(asset.body, 'console.log("admin")');
	assertEquals(
		asset.headers.get("cache-control"),
		"public, max-age=31536000, immutable",
	);
	assertEquals(
		(await get("/assets/app-1a2b.js")).headers.get("cache-control"),
		"public, max-age=31536000, immutable",
	);
	assert(
		(await get("/docs/version.json")).status >= 400,
		"an app that is not built is not served",
	);
	assertEquals(JSON.parse((await get("/api/health")).body), {
		label: "api",
		path: "/health",
	});
	assertEquals(api.seen.at(-1)?.path, "/health");
	assertStringIncludes((await get("/apiary")).body, "<p>web</p>");
}

Deno.test("serve - the builds, as production: SPA fallback, redirects, cache headers, /api", async () => {
	const api = fakeServer("api");
	const root = fakeBuilds();
	const deploy = deployWith(api.origin);
	const gw = gateway(deploy, (name) => ({ dir: `${root}/${name}` }));
	try {
		await checkProduction(gw.origin, api);
	} finally {
		await Promise.all([gw.close(), api.close()]);
		Deno.removeSync(root, { recursive: true });
	}
});
