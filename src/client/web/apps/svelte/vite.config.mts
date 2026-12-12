import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import {
	defineGWA,
	outputDir,
	type PluginOption,
	ASSETS_DIR,
} from "../../config/app.config.ts";
import app from "./deno.json" with { type: "json" };

export default defineGWA({
	app,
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
		}) as PluginOption,
	],
});
