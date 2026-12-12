import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import {
	defineGWA,
	kitBase,
	outputDir,
	type PluginOption,
	ASSETS_DIR,
} from "../../config/app.config.ts";
import app from "./deno.json" with { type: "json" };

export default defineGWA({
	app,
	vendorChunks: false, // SvelteKit splits its own chunks (and needs its runtime chunk where it put it)
	plugins: [
		sveltekit({
			// SvelteKit writes its own output (via the adapter) and picks its own assets dir.
			adapter: adapter({
				pages: outputDir(app),
				assets: outputDir(app),
				fallback: "index.html",
				strict: true,
			}),
			files: { assets: ASSETS_DIR },
			// Its generated files stay in this app's .svelte-kit/, whichever folder the config is loaded
			// from (tests run from src/, editors from the folder they opened): by default it is cwd-relative.
			outDir: new URL(".svelte-kit", import.meta.url).pathname,
			// Its path from deploy.toml ("" when it is the home app), like `base` for the other apps.
			paths: { base: kitBase(app) },
		}) as PluginOption,
	],
});
