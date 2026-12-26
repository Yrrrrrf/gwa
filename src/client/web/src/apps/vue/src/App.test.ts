import { describe, expect, it } from "vite-plus/test";
import { Icon, Counter, selfApp, setFavicon } from "#lib";
import pkg from "../deno.json" with { type: "json" };

describe("Vue App", () => {
	it("has valid package metadata and assets", () => {
		expect(pkg.name).toBe("@apps/vue");
		expect(typeof setFavicon).toBe("function");
		expect(Counter).toBeDefined();
		// deploy.toml, injected by app.config.ts: this app at /<name>/, its logo under it
		expect(selfApp().name).toBe("vue");
		expect(selfApp().base).toBe("/vue/");
		expect(selfApp().logo).toBe("/vue/vue.svg");
		expect(Icon).toBeDefined();
	});
});
