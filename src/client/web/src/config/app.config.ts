// The Vite config of every app. An app's own vite.config.mts only adds its framework.
import "./deno-pipes.ts";
import { defineConfig, type PluginOption } from "vite-plus";
import { infoPlugin, versionPlugin } from "./app-info.ts";
import { buildDir, buildEnvironment, buildTarget } from "./build.ts";
import {
	API_PREFIX,
	appBase,
	loadDeploy,
	upstream,
	withDraft,
} from "./deploy.ts";
import { aliases, sharedPlugins } from "./workspace.ts";

/** An app's own deno.json: the single source of its output name and version. */
export interface GwaApp {
	readonly name: string; // "@apps/react" → "react": its folder, client/deploy.toml name and path
	readonly version: string;
}

/** Each app's assets (served as-is at its base): apps/<app>/src/lib/assets/. */
export const ASSETS_DIR = "src/lib/assets";

/** "@apps/react" → "react" */
const appName = (app: GwaApp) => app.name.split("/").pop() ?? app.name;

/** Where the build of `app` lands: see build.ts. */
export const outputDir = (app: GwaApp) =>
	buildDir(appName(app), app.version, buildEnvironment(), buildTarget());

/** SvelteKit's paths.base: "/<name>", or "" in a native webview, which serves the app at its root. */
export const kitBase = (app: GwaApp): "" | `/${string}` =>
	buildTarget() === "webview" ? "" : `/${appName(app)}`;

/**
 * Dependencies in one cached chunk of their own, so an app change does not refetch them.
 * One chunk, no maxSize: splitting it broke the module execution order in the browser
 * ("undefined is not a function" at load); check a build in a browser before changing this.
 */
const VENDOR_CHUNK = {
	groups: [{ name: "vendor", test: /[\\/]node_modules[\\/]/, priority: 10 }],
};

/** `kit`: SvelteKit owns the base path, the assets, the chunks and the output. */
export function defineGWA(options: {
	app: GwaApp;
	plugins: PluginOption[];
	kit?: boolean;
}) {
	const { app, plugins, kit = false } = options;
	const name = appName(app);
	const { deploy, port } = withDraft(loadDeploy(), name);
	const target = buildTarget();

	return defineConfig({
		// Its own port from client/deploy.toml; strict, since the other apps link to exactly this port.
		server: {
			host: deploy.dev.bind ?? "127.0.0.1",
			port,
			strictPort: true,
			// The API on this app's own origin, as in production: no CORS, the SDK just calls /api.
			proxy: {
				[`^${API_PREFIX}(?:/|$|\\?)`]: {
					target: upstream(deploy.dev),
					ws: true,
					rewrite: (path: string) => path.slice(API_PREFIX.length) || "/",
				},
			},
		},
		...(!kit && {
			base: target === "webview" ? "/" : appBase(name),
			publicDir: ASSETS_DIR,
			build: {
				outDir: outputDir(app),
				emptyOutDir: true, // Outside the app root, so Vite only clears it when told to.
				rolldownOptions: { output: { codeSplitting: VENDOR_CHUNK } },
			},
		}),
		resolve: { alias: aliases },
		plugins: [
			...sharedPlugins(),
			infoPlugin(deploy, name, buildEnvironment(), target),
			versionPlugin(name, app.version),
			...plugins,
		],
		ssr: { noExternal: ["rune-lab", "arkano", "@lucide/svelte"] },
	});
}
