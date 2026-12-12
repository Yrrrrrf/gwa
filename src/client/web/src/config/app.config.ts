import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type PluginOption, type UserConfig } from "vite-plus";
import { apiOrigin, loadDeploy } from "./deploy.ts";

const SDK_ROOT = new URL("../sdk", import.meta.url).pathname;
// Each app's assets (served as-is at "/"): apps/<app>/src/lib/assets/.
export const ASSETS_DIR = "src/lib/assets";

/** An app's own deno.json: the single source of its output name and version. */
export interface GwaApp {
	readonly name: string; // "@apps/react" → output folder "react"
	readonly version: string;
}

/**
 * Where the web build of `app` lands: web/build/<app>/<version>/spa/, one folder per version.
 * Relative to the app's root (src/apps/<app>), as Vite and SvelteKit resolve it.
 */
export const outputDir = (app: GwaApp) =>
	`../../../build/${app.name.split("/").pop()}/${app.version}/spa`;

export interface GwaConfig {
	app: GwaApp;
	plugins?: PluginOption[];
	extraPlugins?: PluginOption[];
	overrides?: UserConfig;
}

export function defineGWA(options: GwaConfig) {
	const { app, plugins = [], extraPlugins = [], overrides = {} } = options;

	return defineConfig(({ mode }) => ({
		// The API origin comes from deploy.toml: api.dev in `vite dev`, the public API in `vite build`.
		define: {
			"import.meta.env.VITE_GWA_API_ORIGIN": JSON.stringify(
				apiOrigin(loadDeploy(), mode === "production"),
			),
		},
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
	}));
}

export type { PluginOption };
