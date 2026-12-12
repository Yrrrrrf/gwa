import { assert, assertEquals, assertThrows } from "@std/assert";
import { apiOrigin, appOrigins, loadDeploy } from "../../../config/deploy.ts";
import { createClient } from "./client.ts";
import { resolveEndpoints, toWebSocketUrl } from "./endpoints.ts";

// deploy.toml is the only source of the real URLs: these tests read it and check
// the rules against whatever it contains, so they never repeat a URL.
const deploy = loadDeploy();
const APPS = new URL("../../../apps/", import.meta.url);
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

// `vite dev` → PROD=false with api.dev, `vite build` → PROD=true with the public API.
for (const [mode, production, wsProtocol] of [
	["dev", false, "ws:"],
	["prod", true, "wss:"],
] as const) {
	Deno.test(`deploy.toml - ${mode} resolves the API origin app.config.ts injects`, () => {
		const origin = apiOrigin(deploy, production);
		const cfg = resolveEndpoints(
			{},
			{ VITE_GWA_API_ORIGIN: origin, PROD: production },
		);
		assertEquals(cfg.environment, mode);
		assertEquals(cfg.apiOrigin, origin);
		const ws = new URL(cfg.wsUrl);
		assertEquals(ws.protocol, wsProtocol);
		assertEquals(ws.host, new URL(cfg.apiOrigin).host);
		assertEquals(ws.pathname, "/ws");
	});
}

Deno.test("deploy.toml - every deployed app exists in apps/", () => {
	for (const name of Object.keys(deploy.apps)) {
		const manifest = JSON.parse(
			Deno.readTextFileSync(new URL(`${name}/deno.json`, APPS)),
		);
		assertEquals(manifest.name.split("/").pop(), name);
	}
});

Deno.test("deploy.toml - production origins are distinct, public HTTPS", () => {
	const origins = [apiOrigin(deploy, true), ...appOrigins(deploy)];
	assertEquals(new Set(origins).size, origins.length);
	for (const origin of origins) {
		const url = new URL(origin);
		assertEquals(url.protocol, "https:");
		assert(!LOOPBACK.has(url.hostname), origin);
	}
});

Deno.test("deploy.toml - invalid files fail loudly", () => {
	const valid =
		'domain = "example.com"\n[api]\nhost = "api"\ndev = "http://127.0.0.1:8080"\n[apps]\nweb = "www"\n';
	assertEquals(loadDeploy(valid).apps, { web: "www" });
	for (const [broken, message] of [
		[valid.replace("example.com", "localhost"), "domain"],
		[valid.replace('host = "api"', 'host = "API.x"'), "api.host"],
		[valid.replace("http://127.0.0.1:8080", "8080"), "api.dev"],
		[valid.replace('web = "www"', 'web = "w w"'), "apps.web"],
	] as const) {
		assertThrows(() => loadDeploy(broken), Error, message);
	}
});

Deno.test("the Vite mode decides the environment: the dev API in a prod build is rejected", () => {
	const dev = apiOrigin(deploy, false);
	if (!LOOPBACK.has(new URL(dev).hostname)) return; // api.dev points at a public API
	assertThrows(
		() => resolveEndpoints({}, { VITE_GWA_API_ORIGIN: dev, PROD: true }),
		Error,
		"Production apiOrigin",
	);
});

Deno.test("no built-in URLs: a missing origin fails loudly", () => {
	assertThrows(
		() => resolveEndpoints({}, {}),
		Error,
		"Missing VITE_GWA_API_ORIGIN",
	);
});

Deno.test("prod rejects http and loopback API origins", () => {
	const api = new URL(apiOrigin(deploy, true));
	api.protocol = "http:";
	for (const [origin, message] of [
		[api.origin, "must use https:"],
		["https://localhost:8080", "loopback"],
	] as const) {
		assertThrows(
			() => resolveEndpoints({}, { VITE_GWA_API_ORIGIN: origin, PROD: true }),
			Error,
			message,
		);
	}
});

Deno.test("trailing slashes on the origin are stripped", () => {
	const origin = apiOrigin(deploy, true);
	const cfg = resolveEndpoints(
		{},
		{ VITE_GWA_API_ORIGIN: `${origin}/`, PROD: true },
	);
	assertEquals(cfg.apiOrigin, origin);
});

// Fixture on the reserved example.com domain (RFC 2606): not a real deployment URL.
Deno.test("createClient - builds encoded artifact URLs against the configured origin", () => {
	const client = createClient({
		endpoints: { environment: "prod", apiOrigin: "https://api.example.com" },
	});
	assertEquals(
		client.artifactUrl("f47ac10b-58cc-4372-a567-0e02b2c3d479.html"),
		"https://api.example.com/artifacts/f47ac10b-58cc-4372-a567-0e02b2c3d479.html",
	);
	assertEquals(
		toWebSocketUrl("https://api.example.com"),
		"wss://api.example.com/ws",
	);
});
