import { defineConfig } from "@inlang/paraglide-js";

// Read by both the Vite plugin and `just i18n`. Languages live in settings.json, next to this file.
export default defineConfig({
	outdir: new URL("../.paraglide", import.meta.url).pathname,
	strategy: ["localStorage", "preferredLanguage", "baseLocale"],
	emitTsDeclarations: true,
});
