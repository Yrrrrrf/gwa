// What every Vite config here shares, apps and SDK packages alike: import paths, translations, styles.
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";
import type { PluginOption } from "vite-plus";
import tsconfig from "./tsconfig.json" with { type: "json" };

/**
 * Vite's aliases are tsconfig.json's `paths`, so an import path is written once.
 * The last target of each is the code; ${configDir} is the app, Vite's root.
 */
export const aliases = Object.entries(tsconfig.compilerOptions.paths).map(
	([key, targets]) => {
		const target = targets[targets.length - 1];
		const path = target.startsWith("${configDir}")
			? target.slice("${configDir}".length)
			: new URL(target, import.meta.url).pathname;
		return {
			find: new RegExp(`^${key.replace("*", "(.+)")}$`),
			replacement: path.replace("*", "$1"),
		};
	},
);

export const sharedPlugins = (): PluginOption[] => [
	// Options: translations/project.inlang/paraglide.config.ts.
	paraglideVitePlugin({
		project: new URL("../translations/project.inlang", import.meta.url)
			.pathname,
	}) as PluginOption,
	tailwindcss() as PluginOption,
];
