import { describe, expect, it } from "vite-plus/test";
import { AppSwitcher, Icon, SharedCounter, selfApp, setFavicon } from "#lib";
import pkg from "../deno.json" with { type: "json" };

describe("React App", () => {
	it("has valid package metadata and assets", () => {
		expect(pkg.name).toBe("@apps/react");
		expect(typeof setFavicon).toBe("function");
		expect(SharedCounter).toBeDefined();
		expect(AppSwitcher).toBeDefined();
		// deploy.toml, injected by app.config.ts: this app at its own path, its logo under it
		expect(selfApp().name).toBe("react");
		expect(selfApp().logo).toBe(`${selfApp().base}react.svg`);
		expect(Icon).toBeDefined();
	});
});
