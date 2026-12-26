import { assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import {
	API_PREFIX,
	appBase,
	checkApps,
	findApp,
	loadDeploy,
	parseDeploy,
	publicOrigin,
	upstream,
} from "./deploy.ts";
import { gwaInfo } from "./app-info.ts";
import { createHandler, route } from "./serve.ts";

const SHARED = `domain = "example.com"
host = "shop"
dev = { http = 8080, db = 8000, grpc = 50051 }
prod = { http = 8180, db = 8100, grpc = 51051 }
`;
const APPS = `[apps]
web = 5173
admin = 5174
`;

Deno.test("dev.bind is shared by the proxy and server", () => {
	const withHost = (bind: string) =>
		parseDeploy(SHARED.replace("dev = {", `dev = { bind = "${bind}",`), APPS);
	assertEquals(
		upstream(withHost("192.168.1.20").dev),
		"http://192.168.1.20:8080",
	);
	for (const invalid of [
		"8.8.8.8",
		"0.0.0.0",
		"192.168.999.999",
		"10.01.2.3",
	]) {
		assertThrows(() => withHost(invalid), Error, "dev.bind");
	}
});
Deno.test("deploy.toml - the real file is valid and every app exists with its logo", () => {
	const deploy = loadDeploy(); // parses, validates, then checks apps/<name>/deno.json and logo
	assertEquals(new URL(publicOrigin(deploy)).protocol, "https:");
});

Deno.test("deploy.toml - a valid file: apps in order, with their ports", () => {
	const deploy = parseDeploy(SHARED, APPS);
	assertEquals(deploy, {
		domain: "example.com",
		host: "shop",
		dev: { http: 8080, db: 8000, grpc: 50051 },
		prod: { http: 8180, db: 8100, grpc: 51051 },
		apps: [
			{ name: "web", port: 5173 },
			{ name: "admin", port: 5174 },
		],
	});
	assertEquals(publicOrigin(deploy), "https://shop.example.com");
	assertEquals(appBase("admin"), "/admin/");
	assertEquals(findApp(deploy, "admin").port, 5174);
	assertThrows(() => findApp(deploy, "blog"), Error, "add `blog = <dev port>`");
});

Deno.test("deploy.toml - every mistake fails loudly, naming the key", () => {
	for (const [shared, message] of [
		[SHARED.replace('"example.com"', '"localhost"'), "domain"],
		[SHARED.replace('host = "shop"', 'host = "Shop Front"'), "host"],
		[SHARED.replace("db = 8100", "db = 8180"), "already used"],
		[SHARED + APPS, "unknown key apps"], // each file holds only its own settings
		[SHARED + "[database]\n", "unknown key database"],
	] as const) {
		const error = assertThrows(() => parseDeploy(shared, APPS), Error, message);
		assertStringIncludes(error.message, "deploy.toml: ");
	}
	for (const [apps, message] of [
		["", "[apps] must"],
		["[apps]\n", "[apps] must"],
		['apps = ["web", "admin"]\n', "[apps] must"], // a list: no ports
		[APPS.replace("admin", "Admin"), "lowercase name"],
		[APPS.replace("admin", "api"), "reserved for the server"],
		[APPS.replace("5174", "70000"), "apps.admin must be a port"],
		[APPS.replace("5174", '"5174"'), "apps.admin must be a port"],
		[APPS.replace("5174", "5173"), "port 5173 is already used by apps.web"],
		[APPS.replace("5174", "8080"), "port 8080 is already used by dev.http"],
		['host = "shop"\n' + APPS, "unknown key host"],
	] as const) {
		const error = assertThrows(() => parseDeploy(SHARED, apps), Error, message);
		assertStringIncludes(error.message, "client/deploy.toml: ");
	}
});

Deno.test("deploy.toml - apps must exist in apps/, named as listed, with their logo", () => {
	const deploy = parseDeploy(SHARED, APPS); // web and admin do not exist in this repo
	assertThrows(
		() => checkApps(deploy),
		Error,
		'apps: "web" has no apps/web/deno.json',
	);
	const dir = Deno.makeTempDirSync();
	try {
		const app = (name: string, declared: string, logo: boolean) => {
			Deno.mkdirSync(`${dir}/${name}/src/lib/assets`, { recursive: true });
			Deno.writeTextFileSync(
				`${dir}/${name}/deno.json`,
				JSON.stringify({ name: declared }),
			);
			const svg = `${dir}/${name}/src/lib/assets/${name}.svg`;
			if (logo) Deno.writeTextFileSync(svg, "<svg/>");
			else Deno.removeSync(svg);
		};
		const apps = new URL(`file://${dir}/`);
		app("web", "@apps/web", true);
		app("admin", "@apps/dashboard", true);
		assertThrows(() => checkApps(deploy, apps), Error, "is named");
		app("admin", "@apps/admin", false);
		assertThrows(() => checkApps(deploy, apps), Error, "has no logo");
		app("admin", "@apps/admin", true);
		assertEquals(checkApps(deploy, apps), deploy);
	} finally {
		Deno.removeSync(dir, { recursive: true });
	}
});

Deno.test("gwaInfo - what each app is told: dev ports, paths, logos, /api", () => {
	const deploy = parseDeploy(SHARED, APPS);
	assertEquals(gwaInfo(deploy, "admin", true), {
		self: "admin",
		dev: true,
		api: API_PREFIX,
		apps: [
			{ name: "web", port: 5173, base: "/web/", logo: "/web/web.svg" },
			{ name: "admin", port: 5174, base: "/admin/", logo: "/admin/admin.svg" },
		],
	});
	assertEquals(gwaInfo(deploy, "admin", false).dev, false);
	assertEquals(gwaInfo(deploy, "admin", false, "demo").env, "demo");
	const native = gwaInfo(deploy, "admin", false, "prod", "webview");
	assertEquals(native.api, "https://shop.example.com/api");
	assertEquals(native.apps[0].base, "https://shop.example.com/web/");
});

Deno.test("route - /api is the server's, /<app>/ that app's, / the first app, the rest nobody's", () => {
	const deploy = parseDeploy(SHARED, APPS);
	for (const [path, expected] of [
		["/", { kind: "redirect", to: "/web/" }],
		["/admin", { kind: "redirect", to: "/admin/" }],
		["/admin/", { kind: "app", name: "admin" }],
		["/admin/users/7", { kind: "app", name: "admin" }],
		["/administrator/", { kind: "none" }], // whole segments only
		["/blog/", { kind: "none" }],
		[API_PREFIX, { kind: "api", path: "/" }],
		[`${API_PREFIX}/health`, { kind: "api", path: "/health" }],
		[
			`${API_PREFIX}/operations/a/b`,
			{
				kind: "api",
				path: "/operations/a/b",
			},
		],
		[`${API_PREFIX}ary`, { kind: "none" }],
	] as const) {
		assertEquals(route(deploy, path), expected, path);
	}
});

Deno.test("CLI and Pi export need only the manifests, not a web checkout", async () => {
	const dir = await Deno.makeTempDir();
	try {
		await Deno.mkdir(`${dir}/config`);
		await Deno.mkdir(`${dir}/client`);
		await Deno.writeTextFile(`${dir}/client/deploy.toml`, APPS);
		for (const file of ["resolve.ts", "deploy.ts"]) {
			await Deno.copyFile(
				new URL(`../../../../config/${file}`, import.meta.url),
				`${dir}/config/${file}`,
			);
		}
		// The first candidate after admin is reserved by the HTTP server.
		await Deno.writeTextFile(
			`${dir}/deploy.toml`,
			SHARED.replace("8080", "5175"),
		);
		const run = (...args: string[]) =>
			new Deno.Command(Deno.execPath(), {
				cwd: dir,
				args: [
					"run",
					"--no-config",
					"--allow-read",
					"config/resolve.ts",
					...args,
				],
			}).output();
		const read = async (...args: string[]) => {
			const { success, stdout, stderr } = await run(...args);
			assertEquals(success, true, new TextDecoder().decode(stderr));
			return JSON.parse(new TextDecoder().decode(stdout));
		};
		assertEquals(await read("new-app", "notes"), 5176);
		assertEquals((await run("new-app", "notes", "5175")).success, false);
		assertEquals((await run("new-app", "api")).success, false);
		const deploy = parseDeploy(SHARED, APPS);
		const pi = await read("pi");
		assertEquals(pi.surfaces, await read("apps"));
		assertEquals(pi.apiPrefix, API_PREFIX);
		assertEquals(`https://${pi.host}`, publicOrigin(deploy));
		assertEquals(
			[pi.httpPort, pi.grpcPort, pi.dbPort],
			[deploy.prod.http, deploy.prod.grpc, deploy.prod.db],
		);
	} finally {
		await Deno.remove(dir, { recursive: true });
	}
});

// A fake API on a free port: it records what reaches it and echoes on WebSockets.
type Seen = {
	path: string;
	origin: string | null;
	body: string;
	method: string;
};

function fakeApi() {
	const seen: Seen[] = [];
	const server = Deno.serve(
		{ hostname: "127.0.0.1", port: 0, onListen: () => {} },
		async (request) => {
			const url = new URL(request.url);
			if (request.headers.get("upgrade") === "websocket") {
				const { socket, response } = Deno.upgradeWebSocket(request, {
					protocol: "gwa",
				});
				socket.onmessage = (e) => socket.send(`api echo ${e.data}`);
				return response;
			}
			seen.push({
				path: `${url.pathname}${url.search}`,
				origin: request.headers.get("origin"),
				body: await request.text(),
				method: request.method,
			});
			return Response.json({ path: url.pathname });
		},
	);
	return {
		origin: `http://127.0.0.1:${server.addr.port}`,
		seen,
		close: () => server.shutdown(),
	};
}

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

/** The production server over fake builds and a fake API, for one test. */
async function withServer(
	test: (origin: string, api: ReturnType<typeof fakeApi>) => Promise<void>,
	api = fakeApi(),
) {
	const root = fakeBuilds();
	const server = Deno.serve(
		{ hostname: "127.0.0.1", port: 0, onListen: () => {} },
		createHandler(
			parseDeploy(SHARED, APPS + "docs = 5175\n"),
			(name) => `${root}/${name}`,
			api.origin,
		),
	);
	try {
		await test(`http://127.0.0.1:${server.addr.port}`, api);
	} finally {
		await Promise.all([server.shutdown(), api.close()]);
		Deno.removeSync(root, { recursive: true });
	}
}

const getter = (origin: string) => async (path: string, init?: RequestInit) => {
	const response = await fetch(`${origin}${path}`, {
		redirect: "manual",
		...init,
	});
	return {
		status: response.status,
		body: await response.text(),
		headers: response.headers,
	};
};

Deno.test("serve - each app at /<name>/: files, SPA routes, redirects, cache headers", () =>
	withServer(async (origin) => {
		const get = getter(origin);
		const root = await get("/?from=link");
		assertEquals(
			[root.status, root.headers.get("location")],
			[308, "/web/?from=link"],
		); // the first app
		const bare = await get("/admin");
		assertEquals([bare.status, bare.headers.get("location")], [308, "/admin/"]);

		const navigation = { headers: { Accept: "text/html" } };
		assertEquals((await get("/web/users/jane.doe", navigation)).status, 200);
		assertEquals((await get("/web/assets/stale.js", navigation)).status, 404);
		const page = await get("/admin/");
		assertStringIncludes(page.body, "<p>admin</p>");
		assertEquals(page.headers.get("cache-control"), "no-cache");
		assertEquals(page.headers.get("x-content-type-options"), "nosniff");
		assertStringIncludes((await get("/admin/users/7")).body, "<p>admin</p>"); // SPA route
		assertStringIncludes((await get("/web/deep/link")).body, "<p>web</p>");
		assertEquals((await get("/web/old-chunk.js")).status, 404); // a missing file is not the page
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

		assertEquals((await get("/docs/")).status, 404); // listed, not built
		assertStringIncludes((await get("/docs/")).body, "not built");
		for (const path of ["/nope/", "/apiary", "/assets/app-1a2b.js"])
			assertEquals((await get(path)).status, 404, path);
	}));

Deno.test("serve - /api loses its prefix and the browser's Origin; bodies pass through", () =>
	withServer(async (origin, api) => {
		const get = getter(origin);
		assertEquals(
			JSON.parse(
				(await get("/api/health?deep=1", { headers: { Origin: origin } })).body,
			),
			{
				path: "/health",
			},
		);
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
		assertEquals(
			[api.seen.at(-1)?.method, api.seen.at(-1)?.body],
			["POST", '{"to":"x"}'],
		);
		assertEquals(JSON.parse((await get("/api")).body), { path: "/" });
	}));

Deno.test("serve - WebSockets to /api pass through both ways, subprotocol included", () =>
	withServer(async (origin) => {
		const socket = new WebSocket(
			`${origin.replace("http", "ws")}/api/ws`,
			"gwa",
		);
		const reply = await new Promise<string>((resolve, reject) => {
			socket.onopen = () => socket.send("hi");
			socket.onmessage = (e) => resolve(String(e.data));
			socket.onerror = () => reject(new Error("socket to /api/ws failed"));
		});
		assertEquals([reply, socket.protocol], ["api echo hi", "gwa"]);
		socket.close();
		await new Promise((resolve) => (socket.onclose = resolve));
	}));

Deno.test("serve - an API that is down is a clear 502, not a hang", async () => {
	const down = {
		origin: "http://127.0.0.1:1",
		seen: [],
		close: () => Promise.resolve(),
	};
	await withServer(async (origin) => {
		const response = await fetch(`${origin}/api/health`);
		assertEquals(response.status, 502);
		assertStringIncludes(await response.text(), "the API");
	}, down);
});
