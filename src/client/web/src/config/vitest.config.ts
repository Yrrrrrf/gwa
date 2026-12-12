import { defineConfig } from "vite-plus";

export default defineConfig({
	// src/ (next to deno.json and node_modules): project globs and the Vite cache resolve there.
	root: new URL("..", import.meta.url).pathname,
	test: {
		globals: true,
		projects: ["./sdk/*/vite.config.ts", "./apps/*/vite.config.*"],
		exclude: [
			"**/node_modules/**",
			"**/.git/**",
			"**/.svelte-kit/**",
			"**/dist/**",
			"**/build/**",
		],
	},
});
