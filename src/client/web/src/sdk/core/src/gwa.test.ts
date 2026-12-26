import { assertEquals, assertThrows } from "@std/assert";
import { type GwaInfo, gwa, gwaEnv, selfApp } from "./gwa.ts";

const info: GwaInfo = {
	self: "react",
	dev: false,
	api: "/api",
	apps: [
		{
			name: "svelte",
			port: 5173,
			base: "/svelte/",
			logo: "/svelte/svelte.svg",
		},
		{ name: "react", port: 5174, base: "/react/", logo: "/react/react.svg" },
		{ name: "vue", port: 5175, base: "/vue/", logo: "/vue/vue.svg" },
	],
};

Deno.test("gwa - missing or inconsistent info fails loudly", () => {
	assertThrows(() => gwa(), Error, "Missing GWA info"); // no Vite here: nothing injected
	assertThrows(
		() => gwa({ ...info, self: "angular" }),
		Error,
		"Missing GWA info",
	);
	assertEquals(gwa(info), info);
	assertEquals(gwa(JSON.stringify(info)), info); // how builds inject it
	assertThrows(() => gwa("{not json"), Error, "Missing GWA info");
});

Deno.test("selfApp - this app's own entry", () => {
	assertEquals(selfApp(info).base, "/react/");
});

Deno.test("gwaEnv - prod unless the build says otherwise", () => {
	assertEquals(gwaEnv(info), "prod");
	assertEquals(gwaEnv({ ...info, env: "demo" }), "demo");
});
