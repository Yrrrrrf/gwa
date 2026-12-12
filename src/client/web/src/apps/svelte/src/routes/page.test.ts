import { describe, expect, it } from "vite-plus/test";
import { AppSwitcher, Icon, Counter, selfApp, setFavicon } from "#lib";
import pkg from "../../deno.json" with { type: "json" };

describe("Svelte App", () => {
	it("has valid package metadata and assets", () => {
		expect(pkg.name).toBe("@apps/svelte");
		expect(typeof setFavicon).toBe("function");
		expect(Counter).toBeDefined();
		expect(AppSwitcher).toBeDefined();
		// deploy.toml, injected by app.config.ts: this app at /<name>/, its logo under it
		expect(selfApp().name).toBe("svelte");
		expect(selfApp().base).toBe("/svelte/");
		expect(selfApp().logo).toBe("/svelte/svelte.svg");
		expect(Icon).toBeDefined();
	});
});
