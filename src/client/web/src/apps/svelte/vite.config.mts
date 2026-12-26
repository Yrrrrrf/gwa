import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import {
	ASSETS_DIR,
	defineGWA,
	kitBase,
	outputDir,
} from "../../config/app.config.ts";
import app from "./deno.json" with { type: "json" };

export default defineGWA({
	app,
	kit: true,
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
			// /svelte from deploy.toml (or "" in a root webview): SvelteKit takes its base here, not from Vite's `base`.
			paths: { base: kitBase(app) },
		}),
	],
});
