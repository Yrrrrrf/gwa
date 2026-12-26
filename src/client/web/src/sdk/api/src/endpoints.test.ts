import { assertEquals, assertThrows } from "@std/assert";
import {
	API_PREFIX,
	loadDeploy,
	publicOrigin,
} from "../../../config/deploy.ts";
import { gwaInfo } from "../../../config/app-info.ts";
import { createClient } from "./client.ts";
import { resolveEndpoints, toWebSocketUrl } from "./endpoints.ts";

// The client holds no URLs: it takes the API from the page's origin. These tests check it
// against deploy.toml's real origins (each app's dev port, and production), so they never repeat one.
const deploy = loadDeploy();
const page = (origin: string) => ({
	origin,
	protocol: new URL(origin).protocol,
});

Deno.test("a native webview calls the full public URL it was built with", () => {
	const cfg = resolveEndpoints(
		{},
		{ origin: "http://tauri.localhost", protocol: "http:" },
		gwaInfo(deploy, deploy.apps[0].name, false, "prod", "webview").api,
	);
	assertEquals(cfg.apiBase, `${publicOrigin(deploy)}/api`);
});

for (const [where, origin, ws] of [
	...deploy.apps.map(
		({ name, port }) =>
			[`${name}'s dev port`, `http://localhost:${port}`, "ws:"] as const,
	),
	["production", publicOrigin(deploy), "wss:"] as const,
]) {
	Deno.test(`a page on the ${where} talks to /api and /api/ws on its own origin`, () => {
		const { api } = gwaInfo(deploy, deploy.apps[0].name, true);
		const cfg = resolveEndpoints({}, page(origin), api);
		assertEquals(cfg.apiBase, `${origin}${API_PREFIX}`);
		const socket = new URL(cfg.wsUrl);
		assertEquals(
			[socket.protocol, socket.host, socket.pathname],
			[ws, new URL(origin).host, `${API_PREFIX}/ws`],
		);
	});
}

Deno.test("an explicit apiBase (tests, tools) goes straight to a server", () => {
	const cfg = resolveEndpoints(
		{ apiBase: "http://127.0.0.1:8080/" },
		undefined,
	);
	assertEquals(cfg, {
		apiBase: "http://127.0.0.1:8080",
		wsUrl: "ws://127.0.0.1:8080/ws",
	});
});

Deno.test("bad endpoints fail loudly", () => {
	for (const [overrides, location, message] of [
		[{}, undefined, "No page to take the API from"],
		[{ apiBase: "/api" }, undefined, "absolute URL"],
		[{ apiBase: "ftp://x.example.com" }, undefined, "http(s) URL"],
		[{ apiBase: "http://x.example.com/api?a=1" }, undefined, "without query"],
		// mixed content: an https page cannot reach an http API
		[
			{ apiBase: "http://x.example.com/api" },
			page(publicOrigin(deploy)),
			"https page needs an https API",
		],
	] as const) {
		assertThrows(() => resolveEndpoints(overrides, location), Error, message);
	}
});

Deno.test("toWebSocketUrl keeps the API's path and maps the protocol", () => {
	assertEquals(
		toWebSocketUrl("https://app.example.com/api"),
		"wss://app.example.com/api/ws",
	);
	assertEquals(
		toWebSocketUrl("http://127.0.0.1:8080"),
		"ws://127.0.0.1:8080/ws",
	);
	assertThrows(
		() => toWebSocketUrl("ftp://x.example.com"),
		Error,
		"Unsupported",
	);
});

// Fixture on the reserved example.com domain (RFC 2606): not a real deployment URL.
Deno.test("createClient - builds encoded artifact URLs under the API", () => {
	const client = createClient({
		endpoints: { apiBase: "https://app.example.com/api" },
	});
	assertEquals(
		client.artifactUrl("f47ac10b-58cc-4372-a567-0e02b2c3d479.html"),
		"https://app.example.com/api/artifacts/f47ac10b-58cc-4372-a567-0e02b2c3d479.html",
	);
});
