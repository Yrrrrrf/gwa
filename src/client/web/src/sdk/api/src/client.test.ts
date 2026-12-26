import { assertEquals, assertRejects } from "@std/assert";
import { ApiFault, createClient } from "./client.ts";

// A real local WebSocket server; `reply` decides how it answers the auth message.
async function withSocketServer(
	reply: (auth: unknown) => unknown | undefined,
	run: (apiBase: string) => Promise<void>,
): Promise<void> {
	const server = Deno.serve(
		{ hostname: "127.0.0.1", port: 0, onListen: () => {} },
		(request) => {
			const { socket, response } = Deno.upgradeWebSocket(request);
			socket.onmessage = (event) => {
				const answer = reply(JSON.parse(String(event.data)));
				if (answer !== undefined) socket.send(JSON.stringify(answer));
			};
			return response;
		},
	);
	try {
		await run(`http://127.0.0.1:${server.addr.port}`);
	} finally {
		await server.shutdown();
	}
}

// Only apiBase matters here: a real local WebSocket server.
const clientFor = (apiBase: string, socketTimeoutMs?: number) =>
	createClient({
		getToken: () => "test-token",
		socketTimeoutMs,
		endpoints: { apiBase },
	});

Deno.test("connectSocket - resolves once the server accepts the token", async () => {
	let received: unknown;
	await withSocketServer(
		(auth) => {
			received = auth;
			return { authenticated: true };
		},
		async (apiBase) => {
			const session = await clientFor(apiBase).connectSocket();
			assertEquals(received, { auth: "test-token" });
			session.close();
		},
	);
});

Deno.test("connectSocket - rejects when the server refuses the token", async () => {
	await withSocketServer(
		() => ({ authenticated: false }),
		async (apiBase) => {
			const fault = await assertRejects(
				() => clientFor(apiBase).connectSocket(),
				ApiFault,
			);
			assertEquals(fault.code, "unauthorized");
		},
	);
});

Deno.test("connectSocket - times out when the server never answers", async () => {
	await withSocketServer(
		() => undefined,
		async (apiBase) => {
			const started = Date.now();
			const fault = await assertRejects(
				() => clientFor(apiBase, 150).connectSocket(),
				ApiFault,
			);
			assertEquals(fault.code, "ws_timeout");
			assertEquals(fault.status, 504);
			const elapsed = Date.now() - started;
			if (elapsed < 140 || elapsed > 2000) {
				throw new Error(`timeout fired after ${elapsed} ms, expected ~150 ms`);
			}
		},
	);
});

Deno.test("connectSocket - rejects without a token, before opening a socket", async () => {
	const client = createClient({ endpoints: { apiBase: "http://127.0.0.1:1" } });
	const fault = await assertRejects(() => client.connectSocket(), ApiFault);
	assertEquals(fault.code, "unauthorized");
});

// ── HTTP: a fake fetch records each request and answers from a table ─────────
// As in a page: the API at /api on the page's origin; routes are the server's own paths.

type Seen = {
	url: string;
	method: string;
	headers: Record<string, string>;
	body?: unknown;
};

function fakeHttp(routes: Record<string, () => Response>) {
	const seen: Seen[] = [];
	const fetchImpl = (async (
		input: RequestInfo | URL,
		init: RequestInit = {},
	) => {
		const url = String(input);
		seen.push({
			url,
			method: init.method ?? "GET",
			headers: { ...(init.headers as Record<string, string>) },
			body: init.body ? JSON.parse(String(init.body)) : undefined,
		});
		return (
			routes[new URL(url).pathname.replace(/^\/api/, "")] ??
			(() => new Response("", { status: 404 }))
		)();
	}) as typeof fetch;
	const client = createClient({
		fetchImpl,
		getToken: () => "t0k",
		endpoints: { apiBase: "https://app.example.com/api" },
	});
	return { client, seen };
}
const json =
	(body: unknown, status = 200) =>
	() =>
		Response.json(body, { status });

Deno.test("http - probes are unauthenticated GETs; operations sends the token", async () => {
	const { client, seen } = fakeHttp({
		"/health": json({ alive: true }),
		"/ready": json({ ready: true }),
		"/operations": json({ operations: ["a"] }),
	});
	assertEquals(await client.health(), { alive: true });
	assertEquals(await client.ready(), { ready: true });
	assertEquals(await client.operations(), { operations: ["a"] });
	assertEquals(
		seen.map((s) => [s.method, s.url, s.headers.Authorization]),
		[
			["GET", "https://app.example.com/api/health", undefined],
			["GET", "https://app.example.com/api/ready", undefined],
			["GET", "https://app.example.com/api/operations", "Bearer t0k"],
		],
	);
});

Deno.test("http - invoke POSTs JSON to an encoded service/operation path", async () => {
	const { client, seen } = fakeHttp({
		"/operations/my%20svc/do%2Fit": json({ ok: 1 }),
	});
	assertEquals(await client.invoke("my svc", "do/it", { x: 1 }), { ok: 1 });
	assertEquals(seen[0].method, "POST");
	assertEquals(seen[0].body, { x: 1 });
	assertEquals(seen[0].headers, {
		"Content-Type": "application/json",
		Authorization: "Bearer t0k",
	});
});

Deno.test("http - rpc returns result, and turns a JSON-RPC error into ApiFault", async () => {
	const ok = fakeHttp({ "/rpc": json({ result: 42 }) });
	assertEquals(await ok.client.rpc("sum", [40, 2]), 42);
	assertEquals(ok.seen[0].body, {
		jsonrpc: "2.0",
		id: 1,
		method: "sum",
		params: [40, 2],
	});

	const bad = fakeHttp({
		"/rpc": json({ error: { code: -32601, message: "nope" } }),
	});
	const fault = await assertRejects(() => bad.client.rpc("missing"), ApiFault);
	assertEquals(
		[fault.status, fault.code, fault.message],
		[400, "-32601", "nope"],
	);
});

Deno.test("http - error responses become ApiFault, with or without a JSON body", async () => {
	const { client } = fakeHttp({
		"/health": json({ code: "down", message: "maintenance" }, 503),
		"/ready": () => new Response("<html>bad gateway</html>", { status: 502 }),
	});
	const withBody = await assertRejects(() => client.health(), ApiFault);
	assertEquals(
		[withBody.status, withBody.code, withBody.message],
		[503, "down", "maintenance"],
	);
	const withoutBody = await assertRejects(() => client.ready(), ApiFault);
	assertEquals(
		[withoutBody.status, withoutBody.code, withoutBody.message],
		[502, "http_error", "HTTP 502"],
	);
});

Deno.test("http - record auth signup/signin omit Bearer token; session sends Bearer token", async () => {
	const { client, seen } = fakeHttp({
		"/auth/signup": json({ access: "jwt-1", actor: "account:alice" }),
		"/auth/signin": json({ access: "jwt-2", actor: "account:alice" }),
		"/auth/session": json({
			actor: "account:alice",
			account: { id: "account:alice", email: "alice@example.test" },
		}),
	});
	assertEquals(
		await client.signup({ email: "alice@example.test", password: "secret" }),
		{ access: "jwt-1", actor: "account:alice" },
	);
	assertEquals(
		await client.signin({ email: "alice@example.test", password: "secret" }),
		{ access: "jwt-2", actor: "account:alice" },
	);
	assertEquals(await client.session(), {
		actor: "account:alice",
		account: { id: "account:alice", email: "alice@example.test" },
	});
	assertEquals(
		seen.map((s) => [s.method, s.url, s.headers.Authorization]),
		[
			["POST", "https://app.example.com/api/auth/signup", undefined],
			["POST", "https://app.example.com/api/auth/signin", undefined],
			["GET", "https://app.example.com/api/auth/session", "Bearer t0k"],
		],
	);
});
