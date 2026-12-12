import { parse } from "smol-toml";
import type { GwaInfo } from "../sdk/core/src/gwa.ts";

// node:fs through a variable: the apps type-check this file (via app.config.ts) without Node types.
const FS = "node:fs";
const { existsSync, readFileSync } = (await import(FS)) as {
	existsSync(path: URL): boolean;
	readFileSync(path: URL, encoding: "utf8"): string;
};

/** web/src/deploy.toml: the one source of every public address (shared with the server). */
export const DEPLOY_FILE = new URL("../deploy.toml", import.meta.url);
/** web/src/apps/: one folder per app, named as in deploy.toml. */
export const APPS_DIR = new URL("../apps/", import.meta.url);

export interface Deploy {
	readonly domain: string;
	/** The one public host: https://<host>.<domain> */
	readonly host: string;
	/** The app served at "/". */
	readonly home: string;
	/** Every app, in button order; each is served at /<name>/ (the home app at /). */
	readonly apps: readonly string[];
	readonly gateway: {
		/** Where the gateway listens: http://127.0.0.1:<port>/ (dev servers or builds) */
		readonly port: number;
		/** Where the gateway sends /api (no trailing slash). */
		readonly api: string;
	};
}

/** The path prefix the server owns: never an app name. */
export const API_PREFIX = "/api";
const RESERVED = new Set([API_PREFIX.slice(1)]);
const LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/; // one DNS label, also a safe URL segment
const DOMAIN = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const KEYS = {
	top: ["domain", "host", "home", "apps", "gateway"],
	gateway: ["port", "api"],
};

function fail(message: string): never {
	throw new Error(`${DEPLOY_FILE.pathname}: ${message}`);
}

function onlyKeys(
	table: Record<string, unknown>,
	allowed: string[],
	where: string,
) {
	for (const key of Object.keys(table))
		if (!allowed.includes(key))
			fail(`unknown key ${where}${key} (allowed: ${allowed.join(", ")})`);
}

/** Validates deploy.toml text: shape, names, the home app and the gateway. */
export function parseDeploy(text: string): Deploy {
	const raw = parse(text) as Record<string, unknown>;
	onlyKeys(raw, KEYS.top, "");
	const {
		domain,
		host,
		home,
		apps,
		gateway: gw,
	} = raw as {
		domain?: unknown;
		host?: unknown;
		home?: unknown;
		apps?: unknown;
		gateway?: { port?: unknown; api?: unknown };
	};
	if (typeof domain !== "string" || !DOMAIN.test(domain))
		fail(`domain must be a domain name (got ${JSON.stringify(domain)})`);
	if (typeof host !== "string" || !LABEL.test(host))
		fail(`host must be a subdomain label (got ${JSON.stringify(host)})`);
	if (!Array.isArray(apps) || apps.length === 0)
		fail("apps must list at least one app");
	for (const name of apps) {
		if (typeof name !== "string" || !LABEL.test(name))
			fail(
				`apps: ${JSON.stringify(name)} must be a lowercase name (a-z, 0-9, -)`,
			);
		if (RESERVED.has(name))
			fail(`apps: "${name}" is reserved for the server (${API_PREFIX}/*)`);
	}
	if (new Set(apps).size !== apps.length) fail("apps: names must be unique");
	if (typeof home !== "string" || !apps.includes(home))
		fail(`home must be one of apps (got ${JSON.stringify(home)})`);
	if (typeof gw !== "object" || gw === null) fail("[gateway] is required");
	onlyKeys(gw, KEYS.gateway, "gateway.");
	if (
		typeof gw.port !== "number" ||
		!Number.isInteger(gw.port) ||
		gw.port < 1 ||
		gw.port > 65535
	)
		fail("gateway.port must be a port number (1-65535)");
	const api =
		typeof gw.api === "string" && URL.canParse(gw.api)
			? new URL(gw.api)
			: undefined;
	if (
		!api ||
		!["http:", "https:"].includes(api.protocol) ||
		api.search ||
		api.hash
	)
		fail("gateway.api must be an http(s) URL without query or fragment");
	return {
		domain,
		host,
		home,
		apps: apps as string[],
		gateway: { port: gw.port, api: api.href.replace(/\/+$/, "") },
	};
}

/** Checks every listed app against apps/: its folder, its deno.json name and its logo. */
export function checkApps(deploy: Deploy, appsDir: URL = APPS_DIR): Deploy {
	for (const name of deploy.apps) {
		const manifest = new URL(`${name}/deno.json`, appsDir);
		if (!existsSync(manifest))
			fail(`apps: "${name}" has no apps/${name}/deno.json`);
		const declared = (
			JSON.parse(readFileSync(manifest, "utf8")) as { name?: string }
		).name;
		if (declared?.split("/").pop() !== name)
			fail(
				`apps: apps/${name}/deno.json is named ${JSON.stringify(declared)}, not @apps/${name}`,
			);
		if (!existsSync(new URL(`${name}/${logoFile(name)}`, appsDir)))
			fail(`apps: "${name}" has no logo at apps/${name}/${logoFile(name)}`);
	}
	return deploy;
}

/** Reads and validates the real deploy.toml, apps included. */
export const loadDeploy = (): Deploy =>
	checkApps(parseDeploy(readFileSync(DEPLOY_FILE, "utf8")));

/** https://<host>.<domain>: the one public origin. */
export const publicOrigin = (deploy: Deploy) =>
	`https://${deploy.host}.${deploy.domain}`;

/** Where an app is served: "/" for home, "/<name>/" for the rest (always ends in "/"). */
export const appBase = (deploy: Deploy, name: string) =>
	name === deploy.home ? "/" : `/${name}/`;

/** The app's logo inside its folder; served at <base><name>.svg. */
export const logoFile = (name: string) => `src/lib/assets/${name}.svg`;

/** What a running app knows about all of them: injected by app.config.ts, read with @sdk/core gwa(). */
export const gwaInfo = (deploy: Deploy, self: string): GwaInfo => ({
	self,
	apps: deploy.apps.map((name) => ({
		name,
		base: appBase(deploy, name),
		logo: `${appBase(deploy, name)}${name}.svg`,
	})),
	api: API_PREFIX,
});

/** Who answers a request path: the API (path with /api removed), or an app. */
export type Route =
	| { readonly kind: "api"; readonly path: string }
	| { readonly kind: "app"; readonly name: string };

export function route(deploy: Deploy, pathname: string): Route {
	if (pathname === API_PREFIX || pathname.startsWith(`${API_PREFIX}/`))
		return { kind: "api", path: pathname.slice(API_PREFIX.length) || "/" };
	const first = pathname.split("/")[1] ?? "";
	const name = deploy.apps.find((app) => app !== deploy.home && app === first);
	return { kind: "app", name: name ?? deploy.home };
}
