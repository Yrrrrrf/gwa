import { defineConfig } from "vite-plus";

export default defineConfig({
	test: {
		globals: true,
		projects: ["./src/sdk/*/vite.config.ts", "./src/apps/*/vite.config.*"],
		exclude: [
			"**/node_modules/**",
			"**/.git/**",
			"**/.svelte-kit/**",
			"**/dist/**",
			"**/build/**",
		],
	},
});
