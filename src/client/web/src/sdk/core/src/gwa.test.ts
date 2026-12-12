import { assertEquals, assertThrows } from "@std/assert";
import {
	appUrl,
	type GwaInfo,
	gwa,
	otherApps,
	probeApp,
	selfApp,
} from "./gwa.ts";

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
const vue = info.apps[2];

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

Deno.test("appUrl - same origin in production, own port on the page's host in dev", () => {
	const page = { protocol: "http:", hostname: "192.168.1.20" };
	assertEquals(appUrl(vue, info, page), "/vue/");
	assertEquals(
		appUrl(vue, { ...info, dev: true }, page),
		"http://192.168.1.20:5175/vue/",
	);
	assertEquals(appUrl(vue, { ...info, dev: true }, undefined), "/vue/"); // no page (SSR, Deno)
});

// A fake server: url → response.
const serve =
	(routes: Record<string, () => Response>): typeof fetch =>
	(input) =>
		Promise.resolve(
			routes[String(input)]?.() ?? new Response("not found", { status: 404 }),
		);

Deno.test("probeApp - live only when the app's own version.json answers", async () => {
	const url = "http://localhost:5175/vue/";
	const json = (body: unknown) => () => Response.json(body);
	const at = `${url}version.json`;
	assertEquals(
		await probeApp(
			url,
			"vue",
			serve({ [at]: json({ name: "vue", version: "1.2.3" }) }),
		),
		{
			name: "vue",
			version: "1.2.3",
		},
	);
	for (const [why, routes] of [
		["not served", {}],
		["an SPA fallback page", { [at]: () => new Response("<!doctype html>") }],
		["another app's file", { [at]: json({ name: "svelte", version: "1" }) }],
		["server error", { [at]: () => new Response("down", { status: 502 }) }],
	] as const) {
		assertEquals(await probeApp(url, "vue", serve(routes)), null, why);
	}
	assertEquals(
		await probeApp(url, "vue", () => Promise.reject(new TypeError("offline"))),
		null,
	);
});
