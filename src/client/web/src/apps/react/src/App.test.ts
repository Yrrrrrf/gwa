import { describe, expect, it } from "vite-plus/test";
import { AppSwitcher, Icon, Counter, selfApp, setFavicon } from "#lib";
import pkg from "../deno.json" with { type: "json" };

describe("React App", () => {
	it("has valid package metadata and assets", () => {
		expect(pkg.name).toBe("@apps/react");
		expect(typeof setFavicon).toBe("function");
		expect(Counter).toBeDefined();
		expect(AppSwitcher).toBeDefined();
		// deploy.toml, injected by app.config.ts: this app at /<name>/, its logo under it
		expect(selfApp().name).toBe("react");
		expect(selfApp().base).toBe("/react/");
		expect(selfApp().logo).toBe("/react/react.svg");
		expect(Icon).toBeDefined();
	});
});
