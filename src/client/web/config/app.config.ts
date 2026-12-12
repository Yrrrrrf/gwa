import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type PluginOption, type UserConfig } from "vite-plus";

// .env.development / .env.production live next to this file (config/).
const ENV_DIR = new URL(".", import.meta.url).pathname;
const SDK_ROOT = new URL("../sdk", import.meta.url).pathname;
// Each app's assets (served as-is at "/"): apps/<app>/src/lib/assets/.
export const ASSETS_DIR = "src/lib/assets";

/** An app's own deno.json: the single source of its output name and version. */
export interface GwaApp {
	readonly name: string; // "@apps/react" → output folder "react"
	readonly version: string;
}

/**
 * Where a build of `app` lands: web/build/<app>/<version>/<app>.<kind>, one folder per version.
 * `kind` is "spa" for the web build; native builds follow the same scheme.
 * Relative to the app's root (apps/<app>), as Vite and SvelteKit resolve it.
 */
export const outputDir = (app: GwaApp, kind = "spa") => {
	const name = app.name.split("/").pop();
	return `../../build/${name}/${app.version}/${name}.${kind}`;
};

export interface GwaConfig {
	app: GwaApp;
	plugins?: PluginOption[];
	extraPlugins?: PluginOption[];
	overrides?: UserConfig;
}

export function defineGWA(options: GwaConfig) {
	const { app, plugins = [], extraPlugins = [], overrides = {} } = options;

	return defineConfig({
		envDir: ENV_DIR,
		publicDir: ASSETS_DIR,
		// Outside the app root, so Vite only clears it when told to.
		build: { outDir: outputDir(app), emptyOutDir: true },
		resolve: {
			alias: [
				{ find: /^@sdk\/([^/]+)$/, replacement: `${SDK_ROOT}/$1/src/mod.ts` },
				{ find: /^@sdk\/(.*)/, replacement: `${SDK_ROOT}/$1` },
				{ find: /^@sdk$/, replacement: `${SDK_ROOT}/mod.ts` },
				{ find: /^#lib\/(.*)/, replacement: "/src/lib/$1" },
				{ find: /^#lib$/, replacement: "/src/lib/mod.ts" },
			],
		},
		plugins: [tailwindcss() as PluginOption, ...plugins, ...extraPlugins],
		ssr: {
			noExternal: ["rune-lab", "arkano"],
		},
		...overrides,
	});
}

export type { PluginOption };
