// What an app learns at build time (__GWA__) and what it says about itself (version.json).
import type { Plugin } from "vite-plus";
import type { GwaInfo } from "../sdk/core/src/gwa.ts";
import type { BuildEnvironment, BuildTarget } from "./build.ts";
import {
	API_PREFIX,
	appBase,
	appIcon,
	type Deploy,
	publicOrigin,
} from "./deploy.ts";

/** Every app (names, ports, paths, logos) and where the API is; read with @sdk/core gwa(). */
export function gwaInfo(
	deploy: Deploy,
	self: string,
	dev: boolean,
	environment: BuildEnvironment = "prod",
	target: BuildTarget = "web",
): GwaInfo {
	// A native webview has its own origin: everything outside the app needs its full public URL.
	const origin = target === "webview" ? publicOrigin(deploy) : "";
	return {
		self,
		dev,
		apps: deploy.apps.map(({ name, port }) => ({
			name,
			port,
			base: `${origin}${appBase(name)}`,
			logo: `${origin}${appIcon(name)}`,
		})),
		api: `${origin}${API_PREFIX}`,
		...(!dev && environment !== "prod" ? { env: environment } : {}),
		...(target === "webview" ? { target } : {}),
	};
}

/**
 * Injects gwaInfo() as __GWA__. A plugin, as only the command says dev (own ports) or build (one
 * origin). A JSON string constant, per app: see @sdk/core gwa.ts for why not import.meta.env.
 */
export const infoPlugin = (
	deploy: Deploy,
	self: string,
	environment: BuildEnvironment,
	target: BuildTarget,
): Plugin => ({
	name: "gwa:info",
	config: (_, { command }) => ({
		define: {
			__GWA__: JSON.stringify(
				JSON.stringify(
					gwaInfo(deploy, self, command === "serve", environment, target),
				),
			),
		},
	}),
});

/** <base>version.json: {name, version}. Served in dev, emitted in builds: shows which version is deployed. */
export function versionPlugin(name: string, version: string): Plugin {
	const path = `${appBase(name)}version.json`;
	const body = JSON.stringify({ name, version });
	return {
		name: "gwa:version",
		configureServer(server) {
			server.middlewares.use("/favicon.ico", (_request, response) => {
				response.statusCode = 302;
				response.setHeader("Location", appIcon(name));
				response.end();
			});
			server.middlewares.use((request, response, next) => {
				const url = (request as { url?: string }).url?.split("?")[0];
				if (url !== path) return next();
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
