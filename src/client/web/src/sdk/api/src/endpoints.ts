// The API origin comes only from deploy.toml: config/app.config.ts injects it as
// VITE_GWA_API_ORIGIN (api.dev in `vite dev`, https://<api.host>.<domain> in `vite build`).
// This module holds no URLs of its own.

export type GwaEnvironment = "dev" | "prod";

export interface EndpointConfig {
	readonly environment: GwaEnvironment;
	readonly apiOrigin: string;
	/** Always derived from apiOrigin: ws(s)://<api host>/ws */
	readonly wsUrl: string;
}

export interface EndpointOverrides {
	readonly environment?: GwaEnvironment;
	readonly apiOrigin?: string;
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

export function resolveEndpoints(
	overrides: EndpointOverrides = {},
	env: EnvRecord = readRuntimeEnv(),
): EndpointConfig {
	const environment = parseEnvironment(env, overrides.environment);
	const raw = overrides.apiOrigin ?? readEnvString(env, "VITE_GWA_API_ORIGIN");
	if (raw === undefined) {
		throw new Error(
			"Missing VITE_GWA_API_ORIGIN: build through config/app.config.ts, which reads deploy.toml",
		);
	}
	const apiOrigin = stripTrailingSlash(raw);
	const config: EndpointConfig = {
		environment,
		apiOrigin,
		wsUrl: toWebSocketUrl(apiOrigin, "/ws"),
	};
	if (environment === "prod") {
		assertProductionSafeUrl("apiOrigin", config.apiOrigin, ["https:"]);
		assertProductionSafeUrl("wsUrl", config.wsUrl, ["wss:"]);
	}
	return config;
}
