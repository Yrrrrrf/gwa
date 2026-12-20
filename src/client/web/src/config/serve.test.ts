import { assertEquals, assertStringIncludes } from "@std/assert";
import { parseDeploy } from "./deploy.ts";
import { createHandler } from "./serve.ts";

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

import { VALID } from "./fixture.ts";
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
			parseDeploy(VALID + "docs = 5175\n"),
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
