import tailwindcss from "@tailwindcss/vite";
import {
	defineConfig,
	type Plugin,
	type PluginOption,
	type UserConfig,
} from "vite-plus";
import {
	API_PREFIX,
	upstream,
	appBase,
	type Deploy,
	findApp,
	gwaInfo,
	loadDeploy,
} from "./deploy.ts";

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

/** The path the app is served at: "/<name>/", once deploy.toml lists it. */
export const basePath = (app: GwaApp): string =>
	appBase(findApp(loadDeploy(), appName(app)).name);

/** SvelteKit's paths.base: basePath without the trailing slash. */
export const kitBase = (app: GwaApp) =>
	basePath(app).replace(/\/$/, "") as `/${string}`;

/** <base>version.json: {name, version}. Served in dev, emitted in builds; the app buttons read it. */
function versionFile(app: GwaApp): Plugin {
	const path = `${basePath(app)}version.json`;
	const body = JSON.stringify({ name: appName(app), version: app.version });
	return {
		name: "gwa:version",
		configureServer(server) {
			server.middlewares.use((request, response, next) => {
				const url = (request as { url?: string }).url?.split("?")[0];
				if (url !== path) return next();
				response.setHeader("Content-Type", "application/json");
				// In dev the other apps ask from their own ports (other origins): it is public anyway.
				response.setHeader("Access-Control-Allow-Origin", "*");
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

/**
 * __GWA__: what the app knows about every app (names, ports, paths, logos) and where the API is;
 * read with @sdk/core gwa(). A plugin, as only the command says dev (own ports) or build (one origin).
 * A JSON string constant, per app: see @sdk/core gwa.ts for why not import.meta.env.
 */
function gwaConstant(deploy: Deploy, self: string): Plugin {
	return {
		name: "gwa:info",
		config: (_, { command }) => ({
			define: {
				__GWA__: JSON.stringify(
					JSON.stringify(gwaInfo(deploy, self, command === "serve")),
				),
			},
		}),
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

/**
 * Dependencies in one cached chunk of their own, so an app change does not refetch them.
 * One chunk, no maxSize: splitting it broke the module execution order in the browser
 * ("undefined is not a function" at load); check a build in a browser before changing this.
 */
const VENDOR_CHUNKS = {
	groups: [{ name: "vendor", test: /[\\/]node_modules[\\/]/, priority: 10 }],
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
	const self = findApp(deploy, appName(app));

	return defineConfig({
		// /<name>/ in dev and production alike: only the origin in front changes.
		base: appBase(self.name),
		// Its own port from deploy.toml; strict, since the other apps link to exactly this port.
		server: {
			port: self.port,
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
			gwaConstant(deploy, self.name),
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
