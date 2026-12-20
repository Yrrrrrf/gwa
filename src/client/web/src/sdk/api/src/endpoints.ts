// The API lives on the page's own origin at /api: Vite's proxy in dev, Caddy in production,
// both forward /api/* to the server from deploy.toml. So the client holds no URLs at all: it derives
// them from where the page is. Outside a page (tests, tools), pass the API's root explicitly.

/** The API's path on the page's origin (deploy.ts API_PREFIX; also GwaInfo.api). */
import { API_PREFIX as API_PATH } from "../../../../../../config/paths.ts";
export { API_PATH };

export interface EndpointConfig {
	/** The API's root, absolute, no trailing slash: <page origin>/api, or the override. */
	readonly apiBase: string;
	/** Always derived from apiBase: ws(s)://<same host><same path>/ws */
	readonly wsUrl: string;
}

export interface EndpointOverrides {
	/** The API's root as an absolute URL, e.g. http://127.0.0.1:8080 (straight to a server). */
	readonly apiBase?: string;
}

/** The part of `location` the endpoints need (a page's location, or a stand-in in tests). */
export type PageLocation = Pick<Location, "origin" | "protocol">;

const stripTrailingSlash = (url: string) => url.replace(/\/+$/, "");

/** http(s)://host/base → ws(s)://host/base<path>: the WebSocket next to the API. */
export function toWebSocketUrl(httpBase: string, path = "/ws"): string {
	const parsed = new URL(httpBase);
	const protocols: Readonly<Record<string, string>> = {
		"https:": "wss:",
		"http:": "ws:",
	};
	const mapped = protocols[parsed.protocol];
	if (!mapped)
		throw new Error(
			`Unsupported API protocol for WebSocket: ${parsed.protocol}`,
		);
	parsed.protocol = mapped;
	parsed.pathname = `${stripTrailingSlash(parsed.pathname)}${path.startsWith("/") ? path : `/${path}`}`;
	parsed.search = "";
	parsed.hash = "";
	return parsed.toString();
}

export function resolveEndpoints(
	overrides: EndpointOverrides = {},
	page: PageLocation | undefined = (globalThis as { location?: PageLocation })
		.location,
): EndpointConfig {
	const raw =
		overrides.apiBase ?? (page ? `${page.origin}${API_PATH}` : undefined);
	if (raw === undefined)
		throw new Error(
			`No page to take the API from: pass endpoints.apiBase (e.g. http://127.0.0.1:8080)`,
		);
	if (!URL.canParse(raw))
		throw new Error(`endpoints.apiBase must be an absolute URL (got "${raw}")`);
	const url = new URL(raw);
	if (!["http:", "https:"].includes(url.protocol) || url.search || url.hash)
		throw new Error(
			`endpoints.apiBase must be an http(s) URL without query or fragment (got "${raw}")`,
		);
	// An https page cannot call an http API: the browser blocks it as mixed content.
	if (page?.protocol === "https:" && url.protocol !== "https:")
		throw new Error(`An https page needs an https API (got "${raw}")`);
	const apiBase = stripTrailingSlash(url.href);
	return { apiBase, wsUrl: toWebSocketUrl(apiBase, "/ws") };
}
