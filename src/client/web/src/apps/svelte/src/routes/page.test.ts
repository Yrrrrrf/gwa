import { describe, expect, it } from "vite-plus/test";
import { Icon, Counter, selfApp, setFavicon } from "#lib";
import pkg from "../../deno.json" with { type: "json" };

// From the manifest, so an app copied by `gwa new-app` keeps a working test.
const name = pkg.name.split("/").pop();

describe(pkg.name, () => {
	it("has valid package metadata and assets", () => {
		expect(typeof setFavicon).toBe("function");
		expect(Counter).toBeDefined();
		// deploy.toml, injected by app.config.ts: this app at /<name>/, its logo under it
		expect(selfApp().name).toBe(name);
		expect(selfApp().base).toBe(`/${name}/`);
		expect(selfApp().logo).toBe(`/${name}/${name}.svg`);
		expect(Icon).toBeDefined();
	});
});
