import { parse } from "smol-toml";

// Without Node types (the apps type-check this file) and without a top-level await
// (svelte-check loads the SDK's Vite config as CommonJS).
interface Fs {
	existsSync(path: URL): boolean;
	readFileSync(path: URL, encoding: "utf8"): string;
}
const { process } = globalThis as unknown as {
	process: {
		env: Record<string, string | undefined>;
		getBuiltinModule(id: "node:fs"): Fs;
	};
};
export const { env } = process;
export const { existsSync, readFileSync } = process.getBuiltinModule("node:fs");

import {
	type App,
	CLIENT_FILE,
	type Deploy,
	SHARED_FILE,
	validateClient,
	validateShared,
} from "../../../../config/deploy.ts";
export {
	API_PREFIX,
	publicOrigin,
	upstream,
	type App,
	type Deploy,
} from "../../../../config/deploy.ts";
export const APPS_DIR = new URL("../apps/", import.meta.url);
const DRAFTS_DIR = new URL("../drafts/", import.meta.url);
const fail = (message: string): never => {
	throw new Error(`client/deploy.toml: ${message}`);
};
export const parseDeploy = (shared: string, client: string): Deploy =>
	validateClient(validateShared(parse(shared)), parse(client));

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

/** Reads and validates the real manifests: shared, then the client's apps. */
export const loadDeploy = (): Deploy =>
	checkApps(
		parseDeploy(
			readFileSync(SHARED_FILE, "utf8"),
			readFileSync(CLIENT_FILE, "utf8"),
		),
	);

/** One app from deploy.toml, or a clear error naming the file. */
export function findApp(deploy: Deploy, name: string): App {
	const app = deploy.apps.find((app) => app.name === name);
	return (
		app ??
		fail(
			`apps/${name} is not in [apps]: add \`${name} = <dev port>\` to serve it`,
		)
	);
}

/** Where an app is served, in dev and in production: "/<name>/". */
export const appBase = (name: string) => `/${name}/`;

/** The app's logo inside its folder; served at <base><name>.svg. */
export const logoFile = (name: string) => `src/lib/assets/${name}.svg`;

/** Public URL path for an app's SVG logo: "/<name>/<name>.svg". */
export const appIcon = (name: string) => `${appBase(name)}${name}.svg`;

/**
 * The app's dev port and the manifest that lists it. A draft (`gwa new-app <name> --local`, in
 * drafts/) is in no manifest: it gets the next free port, in memory only.
 */
export function withDraft(
	deploy: Deploy,
	name: string,
): { deploy: Deploy; port: number } {
	if (
		deploy.apps.some((app) => app.name === name) ||
		!existsSync(new URL(`${name}/deno.json`, DRAFTS_DIR))
	)
		return { deploy, port: findApp(deploy, name).port };
	const { http, grpc, db } = deploy.dev;
	let port = Math.max(...deploy.apps.map((app) => app.port)) + 1;
	while ([http, grpc, db].includes(port)) port++;
	return {
		deploy: { ...deploy, apps: [...deploy.apps, { name, port }] },
		port,
	};
}
