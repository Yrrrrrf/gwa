import { parse } from "smol-toml";

// node:fs through a variable: the apps type-check this file (via app.config.ts) without Node types.
const FS = "node:fs";
const { readFileSync } = (await import(FS)) as {
	readFileSync(path: URL, encoding: "utf8"): string;
};

/** web/src/deploy.toml: the one source of every public origin (shared with the server). */
export const DEPLOY_FILE = new URL("../deploy.toml", import.meta.url);

export interface Deploy {
	readonly domain: string;
	readonly api: { readonly host: string; readonly dev: string };
	/** app name (apps/<name>, deno.json name tail) → subdomain */
	readonly apps: Readonly<Record<string, string>>;
}

const LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/; // one DNS label
const DOMAIN = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

function fail(message: string): never {
	throw new Error(`${DEPLOY_FILE.pathname}: ${message}`);
}

/** Reads and validates deploy.toml (or `text`, for tests). */
export function loadDeploy(text = readFileSync(DEPLOY_FILE, "utf8")): Deploy {
	const raw = parse(text) as Record<string, unknown>;
	const { domain, api, apps } = raw as {
		domain?: unknown;
		api?: { host?: unknown; dev?: unknown };
		apps?: Record<string, unknown>;
	};
	if (typeof domain !== "string" || !DOMAIN.test(domain))
		fail(`domain must be a domain name (got ${JSON.stringify(domain)})`);
	if (typeof api?.host !== "string" || !LABEL.test(api.host))
		fail("api.host must be a subdomain label");
	if (typeof api.dev !== "string" || !URL.canParse(api.dev))
		fail("api.dev must be a full URL");
	if (typeof apps !== "object" || apps === null) fail("[apps] is required");
	for (const [name, host] of Object.entries(apps))
		if (typeof host !== "string" || !LABEL.test(host))
			fail(`apps.${name} must be a subdomain label`);
	return {
		domain,
		api: { host: api.host, dev: api.dev },
		apps: apps as Record<string, string>,
	};
}

/** https://<host>.<domain> */
export const origin = (deploy: Deploy, host: string) =>
	`https://${host}.${deploy.domain}`;

/** The API the client talks to: api.dev in `vite dev`/tests, the public API in `vite build`. */
export const apiOrigin = (deploy: Deploy, production: boolean) =>
	production ? origin(deploy, deploy.api.host) : deploy.api.dev;

/** Every deployed app's origin (the server's production CORS list). */
export const appOrigins = (deploy: Deploy) =>
	Object.values(deploy.apps).map((host) => origin(deploy, host));
