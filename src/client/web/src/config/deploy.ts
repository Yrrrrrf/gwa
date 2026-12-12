import { parse } from "smol-toml";
import type { GwaInfo } from "../sdk/core/src/gwa.ts";

// node:fs through a variable: the apps type-check this file (via app.config.ts) without Node types.
const FS = "node:fs";
const { existsSync, readFileSync } = (await import(FS)) as {
	existsSync(path: URL): boolean;
	readFileSync(path: URL, encoding: "utf8"): string;
};

/** web/src/deploy.toml: where every app lives (shared with the server). */
export const DEPLOY_FILE = new URL("../deploy.toml", import.meta.url);
/** web/src/apps/: one folder per app, named as in deploy.toml. */
export const APPS_DIR = new URL("../apps/", import.meta.url);

export interface App {
	readonly name: string;
	/** Its `vite dev` port: http://localhost:<port>/<name>/ */
	readonly port: number;
}

export interface Deploy {
	readonly domain: string;
	/** The public host: https://<host>.<domain> */
	readonly host: string;
	/** Where this machine's server listens (no trailing slash): /api goes there. */
	readonly api: string;
	/** Every app, in button order; "/" goes to the first. */
	readonly apps: readonly App[];
}

/** The path prefix the server owns: never an app name. */
export const API_PREFIX = "/api";
const LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/; // one DNS label, also a safe URL segment
const DOMAIN = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const KEYS = ["domain", "host", "api", "apps"];

function fail(message: string): never {
	throw new Error(`${DEPLOY_FILE.pathname}: ${message}`);
}

const isPort = (value: unknown): value is number =>
	Number.isInteger(value) &&
	(value as number) >= 1 &&
	(value as number) <= 65535;

/** Validates deploy.toml text: keys, names, ports and the API address. */
export function parseDeploy(text: string): Deploy {
	const raw = parse(text) as Record<string, unknown>;
	for (const key of Object.keys(raw))
		if (!KEYS.includes(key))
			fail(`unknown key ${key} (allowed: ${KEYS.join(", ")})`);
	const { domain, host, api, apps } = raw;

	if (typeof domain !== "string" || !DOMAIN.test(domain))
		fail(`domain must be a domain name (got ${JSON.stringify(domain)})`);
	if (typeof host !== "string" || !LABEL.test(host))
		fail(`host must be a subdomain label (got ${JSON.stringify(host)})`);
	const apiUrl =
		typeof api === "string" && URL.canParse(api) ? new URL(api) : undefined;
	if (
		!apiUrl ||
		!["http:", "https:"].includes(apiUrl.protocol) ||
		apiUrl.search ||
		apiUrl.hash
	)
		fail("api must be an http(s) URL without query or fragment");

	if (
		typeof apps !== "object" ||
		apps === null ||
		Array.isArray(apps) ||
		!Object.keys(apps).length
	)
		fail("[apps] must list at least one app: name = dev port");
	const list = Object.entries(apps).map(([name, port]) => {
		if (!LABEL.test(name))
			fail(`apps: "${name}" must be a lowercase name (a-z, 0-9, -)`);
		if (`/${name}` === API_PREFIX)
			fail(`apps: "${name}" is reserved for the server (${API_PREFIX}/*)`);
		if (!isPort(port))
			fail(
				`apps.${name} must be its dev port (1-65535), got ${JSON.stringify(port)}`,
			);
		return { name, port };
	});
	// Two dev servers cannot share a port, nor take the server's.
	const apiPort = Number(
		apiUrl.port || (apiUrl.protocol === "https:" ? 443 : 80),
	);
	const taken = new Map<number, string>([[apiPort, "api"]]);
	for (const { name, port } of list) {
		if (taken.has(port))
			fail(`apps.${name}: port ${port} is already used by ${taken.get(port)}`);
		taken.set(port, name);
	}
	return { domain, host, api: apiUrl.href.replace(/\/+$/, ""), apps: list };
}

/** Checks every listed app against apps/: its folder, its deno.json name and its logo. */
export function checkApps(deploy: Deploy, appsDir: URL = APPS_DIR): Deploy {
	for (const { name } of deploy.apps) {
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

/** https://<host>.<domain>: the public origin. */
export const publicOrigin = (deploy: Deploy) =>
	`https://${deploy.host}.${deploy.domain}`;

/** One app from deploy.toml, or a clear error naming the file. */
export function findApp(deploy: Deploy, name: string): App {
	const app = deploy.apps.find((app) => app.name === name);
	if (!app)
		fail(
			`apps/${name} is not in [apps]: add \`${name} = <dev port>\` to serve it`,
		);
	return app;
}

/** Where an app is served, in dev and in production: "/<name>/". */
export const appBase = (name: string) => `/${name}/`;

/** The app's logo inside its folder; served at <base><name>.svg. */
export const logoFile = (name: string) => `src/lib/assets/${name}.svg`;

/** What a running app knows about all of them: injected by app.config.ts, read with @sdk/core gwa(). */
export const gwaInfo = (
	deploy: Deploy,
	self: string,
	dev: boolean,
): GwaInfo => ({
	self,
	dev,
	apps: deploy.apps.map(({ name, port }) => ({
		name,
		port,
		base: appBase(name),
		logo: `${appBase(name)}${name}.svg`,
	})),
	api: API_PREFIX,
});

/** Who answers a production request path. */
export type Route =
	| { readonly kind: "api"; readonly path: string } // the path with /api removed
	| { readonly kind: "app"; readonly name: string }
	| { readonly kind: "redirect"; readonly to: string }
	| { readonly kind: "none" };

export function route(deploy: Deploy, pathname: string): Route {
	if (pathname === API_PREFIX || pathname.startsWith(`${API_PREFIX}/`))
		return { kind: "api", path: pathname.slice(API_PREFIX.length) || "/" };
	if (pathname === "/")
		return { kind: "redirect", to: appBase(deploy.apps[0].name) };
	const [, first = "", ...rest] = pathname.split("/");
	if (!deploy.apps.some((app) => app.name === first)) return { kind: "none" };
	return rest.length
		? { kind: "app", name: first }
		: { kind: "redirect", to: appBase(first) };
}
