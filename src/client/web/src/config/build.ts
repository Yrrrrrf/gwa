// Where a build lands, shared with gwa-native and the preview: build/<app>/<version>/spa for
// production web, .../<env>/spa for the others and .../webview for a native package, so none
// overwrites another.
import { env } from "./deploy.ts";

export type BuildEnvironment = "dev" | "demo" | "prod";
export type BuildTarget = "web" | "webview";

const BUILD_ROOT = new URL("../../build/", import.meta.url).pathname;

export function buildEnvironment(
	raw = env.VITE_GWA_ENVIRONMENT ?? "prod",
): BuildEnvironment {
	if (raw === "dev" || raw === "demo" || raw === "prod") return raw;
	throw new Error(
		`VITE_GWA_ENVIRONMENT must be dev, demo or prod (got "${raw}")`,
	);
}

/** "webview" when gwa-native builds the app into a native package. */
export const buildTarget = (): BuildTarget =>
	env.GWA_NATIVE === "1" ? "webview" : "web";

export function buildDir(
	name: string,
	version: string,
	environment: BuildEnvironment = "prod",
	target: BuildTarget = "web",
): string {
	const root = `${BUILD_ROOT}${name}/${version}`;
	if (target === "webview") return `${root}/webview`;
	return environment === "prod" ? `${root}/spa` : `${root}/${environment}/spa`;
}
