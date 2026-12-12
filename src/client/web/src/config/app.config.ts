import tailwindcss from "@tailwindcss/vite";
import {
	defineConfig,
	type Plugin,
	type PluginOption,
	type UserConfig,
} from "vite-plus";
import { appBase, gwaInfo, loadDeploy } from "./deploy.ts";

const SDK_ROOT = new URL("../sdk", import.meta.url).pathname;
// Each app's assets (served as-is at its base): apps/<app>/src/lib/assets/.
export const ASSETS_DIR = "src/lib/assets";

/** An app's own deno.json: the single source of its output name and version. */
export interface GwaApp {
	readonly name: string; // "@apps/react" → "react": its folder, deploy.toml name and path
	readonly version: string;
}

/** "@apps/react" → "react" */
export const appName = (app: GwaApp) => app.name.split("/").pop() ?? app.name;

/**
 * Where the web build of `app` lands: web/build/<app>/<version>/spa/, one folder per version.
 * Relative to the app's root (src/apps/<app>), as Vite and SvelteKit resolve it.
 */
export const outputDir = (app: GwaApp) =>
	`../../../build/${appName(app)}/${app.version}/spa`;

/** The path the app is served at, from deploy.toml: "/" for the home app, "/<name>/" for the rest. */
export function basePath(app: GwaApp): string {
	const deploy = loadDeploy();
	if (!deploy.apps.includes(appName(app)))
		throw new Error(
			`apps/${appName(app)} is not in deploy.toml apps: add "${appName(app)}" there to serve it`,
		);
	return appBase(deploy, appName(app));
}

/** SvelteKit's paths.base: basePath without the trailing slash ("" for the home app). */
export const kitBase = (app: GwaApp) =>
	basePath(app).replace(/\/$/, "") as "" | `/${string}`;

/** <base>version.json: {name, version}. Served in dev, emitted in builds; the app buttons read it. */
function versionFile(app: GwaApp): Plugin {
	const path = `${basePath(app)}version.json`;
	const body = JSON.stringify({ name: appName(app), version: app.version });
	return {
		name: "gwa:version",
		configureServer(server) {
			server.middlewares.use((request, response, next) => {
				const url = (request as { url?: string }).url?.split("?")[0];
				if (url !== path && url !== "/version.json") return next();
				response.setHeader("Content-Type", "application/json");
				response.setHeader("Cache-Control", "no-cache");
				response.end(body);
			});
		},
		generateBundle() {
			if (this.environment?.config.consumer === "server") return; // SvelteKit's SSR pass
			this.emitFile({ type: "asset", fileName: "version.json", source: body });
		},
	};
}

export interface GwaConfig {
	app: GwaApp;
	plugins?: PluginOption[];
	extraPlugins?: PluginOption[];
	/** Dependencies in their own cached chunks (default true). SvelteKit arranges its own: false there. */
	vendorChunks?: boolean;
	overrides?: UserConfig;
}

/** Dependencies in their own cached chunks, so an app change does not refetch them. */
const VENDOR_CHUNKS = {
	minSize: 20_000,
	groups: [
		{
			name: "vendor",
			test: /[\\/]node_modules[\\/]/,
			entriesAware: true,
			entriesAwareMergeThreshold: 20_000,
			minSize: 20_000,
			maxSize: 250_000,
			priority: 10,
		},
	],
};

export function defineGWA(options: GwaConfig) {
	const {
		app,
		plugins = [],
		extraPlugins = [],
		vendorChunks = true,
		overrides = {},
	} = options;
	const deploy = loadDeploy();
	const base = basePath(app);

	return defineConfig({
		// The app lives at its path on the one origin (dev gateway and production alike).
		base,
		// What the app knows about every app (names, paths, logos) and where the API is: @sdk/core gwa().
		// A JSON string constant, per app (see @sdk/core gwa.ts for why not import.meta.env); gwa() parses it.
		define: {
			__GWA__: JSON.stringify(JSON.stringify(gwaInfo(deploy, appName(app)))),
		},
		publicDir: ASSETS_DIR,
		// Outside the app root, so Vite only clears it when told to.
		build: {
			outDir: outputDir(app),
			emptyOutDir: true,
			...(vendorChunks
				? { rolldownOptions: { output: { codeSplitting: VENDOR_CHUNKS } } }
				: {}),
		},
		resolve: {
			alias: [
				{ find: /^@sdk\/([^/]+)$/, replacement: `${SDK_ROOT}/$1/src/mod.ts` },
				{ find: /^@sdk\/(.*)/, replacement: `${SDK_ROOT}/$1` },
				{ find: /^@sdk$/, replacement: `${SDK_ROOT}/mod.ts` },
				{ find: /^#lib\/(.*)/, replacement: "/src/lib/$1" },
				{ find: /^#lib$/, replacement: "/src/lib/mod.ts" },
			],
		},
		plugins: [
			tailwindcss() as PluginOption,
			versionFile(app),
			...plugins,
			...extraPlugins,
		],
		ssr: {
			noExternal: ["rune-lab", "arkano"],
		},
		...overrides,
	});
}

export type { PluginOption };
