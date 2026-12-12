// Endpoint values live only in web/config/.env.development (vite dev) and
// web/config/.env.production (vite build). This module holds no URLs of its own.

export type GwaEnvironment = "dev" | "prod";

export interface EndpointConfig {
	readonly environment: GwaEnvironment;
	readonly apiOrigin: string;
	readonly wsUrl: string;
	readonly dbEndpoint: string | null;
	readonly dbNamespace: string;
	readonly dbName: string;
	readonly mainOrigin: string;
	readonly visionOrigin: string;
}

export interface EndpointOverrides {
	readonly environment?: GwaEnvironment;
	readonly apiOrigin?: string;
	readonly wsUrl?: string;
	readonly dbEndpoint?: string | null;
	readonly dbNamespace?: string;
	readonly dbName?: string;
	readonly mainOrigin?: string;
	readonly visionOrigin?: string;
}

type EnvRecord = Readonly<Record<string, string | boolean | undefined>>;
type MetaWithEnv = ImportMeta & { readonly env?: EnvRecord };

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function readRuntimeEnv(): EnvRecord {
	const metaEnv = (import.meta as MetaWithEnv).env;
	if (metaEnv) return metaEnv;
	const denoEnv = (
		globalThis as {
			readonly Deno?: { readonly env?: { toObject(): Record<string, string> } };
		}
	).Deno?.env;
	if (!denoEnv) return {};
	try {
		return denoEnv.toObject();
	} catch {
		return {};
	}
}

function readEnvString(env: EnvRecord, key: string): string | undefined {
	const raw = env[key];
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function requireValue(
	override: string | undefined,
	env: EnvRecord,
	key: string,
): string {
	const value = override ?? readEnvString(env, key);
	if (value === undefined) {
		throw new Error(
			`Missing ${key}: set it in web/config/.env.development (vite dev) or web/config/.env.production (vite build)`,
		);
	}
	return value;
}

function stripTrailingSlash(url: string): string {
	return url.replace(/\/+$/, "");
}

export function toWebSocketUrl(httpOrigin: string, path = "/ws"): string {
	const parsed = new URL(httpOrigin);
	const protocolMap: Readonly<Record<string, string>> = {
		"https:": "wss:",
		"http:": "ws:",
		"wss:": "wss:",
		"ws:": "ws:",
	};
	const mapped = protocolMap[parsed.protocol];
	if (!mapped) {
		throw new Error(
			`Unsupported origin protocol for WebSocket: ${parsed.protocol}`,
		);
	}
	parsed.protocol = mapped;
	parsed.pathname = path.startsWith("/") ? path : `/${path}`;
	parsed.search = "";
	parsed.hash = "";
	return stripTrailingSlash(parsed.toString());
}

// The Vite mode decides the environment: `vite build` → prod, `vite dev` → dev.
function parseEnvironment(
	env: EnvRecord,
	override?: GwaEnvironment,
): GwaEnvironment {
	if (override) return override;
	return env.PROD === true ? "prod" : "dev";
}

function assertProductionSafeUrl(
	label: string,
	value: string,
	allowedProtocols: readonly string[],
): void {
	const parsed = new URL(value);
	if (!allowedProtocols.includes(parsed.protocol)) {
		throw new Error(
			`Production ${label} must use ${allowedProtocols.join(" or ")} (got "${value}")`,
		);
	}
	if (LOOPBACK_HOSTS.has(parsed.hostname)) {
		throw new Error(
			`Production ${label} cannot target loopback host "${parsed.hostname}" ("${value}")`,
		);
	}
}

function validateProductionConfig(config: EndpointConfig): void {
	assertProductionSafeUrl("apiOrigin", config.apiOrigin, ["https:"]);
	assertProductionSafeUrl("wsUrl", config.wsUrl, ["wss:"]);
	assertProductionSafeUrl("mainOrigin", config.mainOrigin, ["https:"]);
	assertProductionSafeUrl("visionOrigin", config.visionOrigin, ["https:"]);
	if (config.dbEndpoint !== null) {
		assertProductionSafeUrl("dbEndpoint", config.dbEndpoint, [
			"wss:",
			"https:",
		]);
	}
}

function resolveDbEndpoint(
	overrides: EndpointOverrides,
	env: EnvRecord,
): string | null {
	const raw =
		overrides.dbEndpoint !== undefined
			? overrides.dbEndpoint
			: (readEnvString(env, "VITE_GWA_DB_ENDPOINT") ?? null);
	return raw ? stripTrailingSlash(raw) : null;
}

export function resolveEndpoints(
	overrides: EndpointOverrides = {},
	env: EnvRecord = readRuntimeEnv(),
): EndpointConfig {
	const environment = parseEnvironment(env, overrides.environment);
	const apiOrigin = stripTrailingSlash(
		requireValue(overrides.apiOrigin, env, "VITE_GWA_API_ORIGIN"),
	);
	const wsUrl = stripTrailingSlash(
		overrides.wsUrl ??
			readEnvString(env, "VITE_GWA_WS_URL") ??
			toWebSocketUrl(apiOrigin, "/ws"),
	);
	const config: EndpointConfig = {
		environment,
		apiOrigin,
		wsUrl,
		dbEndpoint: resolveDbEndpoint(overrides, env),
		dbNamespace: requireValue(
			overrides.dbNamespace,
			env,
			"VITE_GWA_DB_NAMESPACE",
		),
		dbName: requireValue(overrides.dbName, env, "VITE_GWA_DB_NAME"),
		mainOrigin: stripTrailingSlash(
			requireValue(overrides.mainOrigin, env, "VITE_GWA_MAIN_ORIGIN"),
		),
		visionOrigin: stripTrailingSlash(
			requireValue(overrides.visionOrigin, env, "VITE_GWA_VISION_ORIGIN"),
		),
	};
	if (environment === "prod") {
		validateProductionConfig(config);
	}
	return config;
}
