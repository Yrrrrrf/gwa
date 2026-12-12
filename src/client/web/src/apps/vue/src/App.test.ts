import { describe, expect, it } from "vite-plus/test";
import { AppSwitcher, Icon, SharedCounter, selfApp, setFavicon } from "#lib";
import pkg from "../deno.json" with { type: "json" };

describe("Vue App", () => {
	it("has valid package metadata and assets", () => {
		expect(pkg.name).toBe("@apps/vue");
		expect(typeof setFavicon).toBe("function");
		expect(SharedCounter).toBeDefined();
		expect(AppSwitcher).toBeDefined();
		// deploy.toml, injected by app.config.ts: this app at its own path, its logo under it
		expect(selfApp().name).toBe("vue");
		expect(selfApp().logo).toBe(`${selfApp().base}vue.svg`);
		expect(Icon).toBeDefined();
	});
});
