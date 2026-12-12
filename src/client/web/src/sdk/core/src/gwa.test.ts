import { assertEquals, assertThrows } from "@std/assert";
import { type GwaInfo, gwa, otherApps, probeApp, selfApp } from "./gwa.ts";

const info: GwaInfo = {
	self: "react",
	api: "/api",
	apps: [
		{ name: "svelte", base: "/", logo: "/svelte.svg" },
		{ name: "react", base: "/react/", logo: "/react/react.svg" },
		{ name: "vue", base: "/vue/", logo: "/vue/vue.svg" },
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

Deno.test("gwa - self and the other apps, in deploy.toml order", () => {
	assertEquals(selfApp(info).base, "/react/");
	assertEquals(
		otherApps(info).map((app) => app.name),
		["svelte", "vue"],
	);
});

// A fake origin: path → response.
const serve =
	(routes: Record<string, () => Response>): typeof fetch =>
	(input) => {
		const path = String(input);
		return Promise.resolve(
			routes[path]?.() ?? new Response("not found", { status: 404 }),
		);
	};

Deno.test("probeApp - live only when the app's own version.json answers", async () => {
	const vue = info.apps[2];
	const json = (body: unknown) => () => Response.json(body);
	assertEquals(
		await probeApp(
			vue,
			serve({ "/vue/version.json": json({ name: "vue", version: "1.2.3" }) }),
		),
		{ name: "vue", version: "1.2.3" },
	);
	for (const [why, routes] of [
		["not served", {}],
		[
			"an SPA fallback page",
			{ "/vue/version.json": () => new Response("<!doctype html>") },
		],
		[
			"another app's file",
			{ "/vue/version.json": json({ name: "svelte", version: "1" }) },
		],
		[
			"gateway error",
			{ "/vue/version.json": () => new Response("down", { status: 502 }) },
		],
	] as const) {
		assertEquals(await probeApp(vue, serve(routes)), null, why);
	}
	assertEquals(
		await probeApp(vue, () => Promise.reject(new TypeError("offline"))),
		null,
	);
});
