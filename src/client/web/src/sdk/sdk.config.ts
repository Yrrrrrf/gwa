import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig, type PluginOption } from "vite-plus";
import { aliases, sharedPlugins } from "../config/workspace.ts";

/** The Vite config of every SDK package with Svelte code: for its tests and type checks. */
export const defineSveltePkg = () =>
	defineConfig({
		resolve: { alias: aliases },
		plugins: [
			...sharedPlugins(),
			svelte({
				configFile: false,
				compilerOptions: { runes: true },
			}) as PluginOption,
		],
	});
