import { parse } from "smol-toml";
import type { GwaInfo } from "../sdk/core/src/gwa.ts";

// node:fs through a variable: the apps type-check this file (via app.config.ts) without Node types.
const FS = "node:fs";
const { existsSync, readFileSync } = (await import(FS)) as {
	existsSync(path: URL): boolean;
	readFileSync(path: URL, encoding: "utf8"): string;
};

import {
	API_PREFIX,
	DEPLOY_FILE,
	type App,
	type Deploy,
	fail,
	validateDeploy,
} from "../../../../config/deploy.ts";
export {
	API_PREFIX,
	DEPLOY_FILE,
	publicOrigin,
	upstream,
	type App,
	type Deploy,
} from "../../../../config/deploy.ts";
export const APPS_DIR = new URL("../apps/", import.meta.url);
export const parseDeploy = (text: string): Deploy =>
	validateDeploy(parse(text));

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
