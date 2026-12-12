import { describe, expect, it } from "vite-plus/test";
import { Counter, Icon, setFavicon } from "#lib";
import pkg from "../../deno.json" with { type: "json" };

describe("Svelte App", () => {
	it("has valid package metadata and assets", () => {
		expect(pkg.name).toBe("@apps/svelte");
		expect(typeof setFavicon).toBe("function");
		expect(Counter).toBeDefined();
		expect(Icon).toBeDefined();
	});
});
