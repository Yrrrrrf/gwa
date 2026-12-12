import { assert, assertEquals, assertThrows } from "@std/assert";
import { createClient } from "./client.ts";
import { resolveEndpoints, toWebSocketUrl } from "./endpoints.ts";

// The env files are the only source of the real URLs: these tests read them and
// check rules against whatever they contain, so they never repeat a URL.

// Load the committed env files exactly as Vite would see them (KEY=VALUE, # comments).
function loadEnvFile(name: string): Record<string, string> {
	const text = Deno.readTextFileSync(
		new URL(`../../../config/${name}`, import.meta.url),
	);
	const env: Record<string, string> = {};
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const eq = trimmed.indexOf("=");
		if (eq > 0) env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
	}
	return env;
}

// `vite dev` → PROD=false, `vite build` → PROD=true.
type TestEnv = Record<string, string | boolean>;
const DEV_FILE = loadEnvFile(".env.development");
const PROD_FILE = loadEnvFile(".env.production");
const DEV_ENV: TestEnv = { ...DEV_FILE, PROD: false };
const PROD_ENV: TestEnv = { ...PROD_FILE, PROD: true };

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const hostOf = (url: string) => new URL(url).hostname;

// Each file's values come through unchanged, and the WebSocket URL is derived from the API origin.
for (const [name, file, env, environment, wsProtocol] of [
	[".env.development", DEV_FILE, DEV_ENV, "dev", "ws:"],
	[".env.production", PROD_FILE, PROD_ENV, "prod", "wss:"],
] as const) {
	Deno.test(`${name} - resolves exactly the values in the file`, () => {
		const cfg = resolveEndpoints({}, env);
		assertEquals(cfg.environment, environment);
		assertEquals(cfg.apiOrigin, file.VITE_GWA_API_ORIGIN);
		assertEquals(cfg.mainOrigin, file.VITE_GWA_MAIN_ORIGIN);
		assertEquals(cfg.visionOrigin, file.VITE_GWA_VISION_ORIGIN);
		assertEquals(cfg.dbNamespace, file.VITE_GWA_DB_NAMESPACE);
		assertEquals(cfg.dbName, file.VITE_GWA_DB_NAME);
		assertEquals(cfg.dbEndpoint, file.VITE_GWA_DB_ENDPOINT ?? null);
		const ws = new URL(cfg.wsUrl);
		assertEquals(ws.protocol, wsProtocol);
		assertEquals(ws.host, new URL(cfg.apiOrigin).host);
		assertEquals(ws.pathname, "/ws");
	});
}

Deno.test(".env.development - points at the local machine", () => {
	for (const key of [
		"VITE_GWA_API_ORIGIN",
		"VITE_GWA_MAIN_ORIGIN",
		"VITE_GWA_VISION_ORIGIN",
	]) {
		assert(
			LOOPBACK.has(hostOf(DEV_FILE[key])),
			`${key} should be loopback in dev`,
		);
	}
});

Deno.test("both env files define the same keys", () => {
	assertEquals(Object.keys(DEV_FILE).sort(), Object.keys(PROD_FILE).sort());
});

Deno.test("the Vite mode decides the environment: dev values in a prod build are rejected", () => {
	assertThrows(
		() => resolveEndpoints({}, { ...DEV_ENV, PROD: true }),
		Error,
		"Production apiOrigin",
	);
});

Deno.test("no built-in URLs: a missing value fails loudly", () => {
	assertThrows(
		() => resolveEndpoints({}, {}),
		Error,
		"Missing VITE_GWA_API_ORIGIN",
	);
	const { VITE_GWA_MAIN_ORIGIN: _, ...withoutMain } = PROD_ENV;
	assertThrows(
		() => resolveEndpoints({}, withoutMain),
		Error,
		"Missing VITE_GWA_MAIN_ORIGIN",
	);
});

Deno.test("prod rejects a downgraded (http) version of the configured API origin", () => {
	const api = new URL(PROD_FILE.VITE_GWA_API_ORIGIN);
	api.protocol = "http:";
	assertThrows(
		() =>
			resolveEndpoints({}, { ...PROD_ENV, VITE_GWA_API_ORIGIN: api.origin }),
		Error,
		"must use https:",
	);
	assertThrows(
		() =>
			resolveEndpoints(
				{},
				{ ...PROD_ENV, VITE_GWA_API_ORIGIN: "https://localhost:8080" },
			),
		Error,
		"loopback",
	);
});

Deno.test("trailing slashes on the configured origin are stripped", () => {
	const origin = PROD_FILE.VITE_GWA_API_ORIGIN;
	const cfg = resolveEndpoints(
		{},
		{ ...PROD_ENV, VITE_GWA_API_ORIGIN: `${origin}/` },
	);
	assertEquals(cfg.apiOrigin, origin);
});

// Fixture on the reserved example.com domain (RFC 2606): not a real deployment URL.
Deno.test("createClient - builds encoded artifact URLs against the configured origin", () => {
	const client = createClient({
		endpoints: {
			environment: "prod",
			apiOrigin: "https://api.example.com",
			dbNamespace: "app",
			dbName: "main",
			mainOrigin: "https://app.example.com",
			visionOrigin: "https://vision.example.com",
		},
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
