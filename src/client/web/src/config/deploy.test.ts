import { assertEquals, assertThrows } from "@std/assert";
import {
	API_PREFIX,
	appBase,
	checkApps,
	findApp,
	gwaInfo,
	loadDeploy,
	parseDeploy,
	publicOrigin,
	route,
} from "./deploy.ts";

const VALID = `domain = "example.com"
host = "shop"
api = "http://127.0.0.1:8080/"
[apps]
web = 5173
admin = 5174
`;

Deno.test("deploy.toml - the real file is valid and every app exists with its logo", () => {
	const deploy = loadDeploy(); // parses, validates, then checks apps/<name>/deno.json and logo
	assertEquals(new URL(publicOrigin(deploy)).protocol, "https:");
});

Deno.test("deploy.toml - a valid file: apps in order, with their ports", () => {
	const deploy = parseDeploy(VALID);
	assertEquals(deploy, {
		domain: "example.com",
		host: "shop",
		api: "http://127.0.0.1:8080", // trailing slash dropped
		apps: [
			{ name: "web", port: 5173 },
			{ name: "admin", port: 5174 },
		],
	});
	assertEquals(publicOrigin(deploy), "https://shop.example.com");
	assertEquals(appBase("admin"), "/admin/");
	assertEquals(findApp(deploy, "admin").port, 5174);
	assertThrows(() => findApp(deploy, "blog"), Error, "add `blog = <dev port>`");
});

Deno.test("deploy.toml - every mistake fails loudly, naming the key", () => {
	for (const [broken, message] of [
		[VALID.replace('"example.com"', '"localhost"'), "domain"],
		[VALID.replace('host = "shop"', 'host = "Shop Front"'), "host"],
		[
			VALID.replace('"http://127.0.0.1:8080/"', '"127.0.0.1:8080"'),
			"api must be",
		],
		[
			VALID.replace('"http://127.0.0.1:8080/"', '"http://127.0.0.1:8080/?x=1"'),
			"api must be",
		],
		[VALID.replace(/\[apps\][\s\S]*/, ""), "[apps] must list"],
		[VALID.replace(/web = 5173\nadmin = 5174/, ""), "[apps] must list"],
		[VALID.replace("admin = 5174", "Admin = 5174"), "lowercase name"],
		[VALID.replace("admin = 5174", "api = 5174"), "reserved for the server"],
		[
			VALID.replace("admin = 5174", "admin = 70000"),
			"apps.admin must be its dev port",
		],
		[
			VALID.replace("admin = 5174", 'admin = "5174"'),
			"apps.admin must be its dev port",
		],
		[
			VALID.replace("admin = 5174", "admin = 5173"),
			"port 5173 is already used by web",
		],
		[
			VALID.replace("admin = 5174", "admin = 8080"),
			"port 8080 is already used by api",
		],
		[
			VALID.replace(/\[apps\][\s\S]*/, 'apps = ["web", "admin"]\n'),
			"[apps] must list",
		], // a list: no ports
		[`${VALID}home = "web"\n`, "apps.home must be its dev port"], // below [apps]: an app entry
		[`home = "web"\n${VALID}`, "unknown key home"], // the old layout
		[`gateway = 1\n${VALID}`, "unknown key gateway"],
	] as const) {
		assertThrows(() => parseDeploy(broken), Error, message);
	}
});

Deno.test("deploy.toml - apps must exist in apps/, named as listed, with their logo", () => {
	const deploy = parseDeploy(VALID); // web and admin do not exist in this repo
	assertThrows(
		() => checkApps(deploy),
		Error,
		'apps: "web" has no apps/web/deno.json',
	);
	const dir = Deno.makeTempDirSync();
	try {
		const app = (name: string, declared: string, logo: boolean) => {
			Deno.mkdirSync(`${dir}/${name}/src/lib/assets`, { recursive: true });
			Deno.writeTextFileSync(
				`${dir}/${name}/deno.json`,
				JSON.stringify({ name: declared }),
			);
			const svg = `${dir}/${name}/src/lib/assets/${name}.svg`;
			if (logo) Deno.writeTextFileSync(svg, "<svg/>");
			else Deno.removeSync(svg);
		};
		const apps = new URL(`file://${dir}/`);
		app("web", "@apps/web", true);
		app("admin", "@apps/dashboard", true);
		assertThrows(() => checkApps(deploy, apps), Error, "is named");
		app("admin", "@apps/admin", false);
		assertThrows(() => checkApps(deploy, apps), Error, "has no logo");
		app("admin", "@apps/admin", true);
		assertEquals(checkApps(deploy, apps), deploy);
	} finally {
		Deno.removeSync(dir, { recursive: true });
	}
});

Deno.test("gwaInfo - what each app is told: dev ports, paths, logos, /api", () => {
	const deploy = parseDeploy(VALID);
	assertEquals(gwaInfo(deploy, "admin", true), {
		self: "admin",
		dev: true,
		api: API_PREFIX,
		apps: [
			{ name: "web", port: 5173, base: "/web/", logo: "/web/web.svg" },
			{ name: "admin", port: 5174, base: "/admin/", logo: "/admin/admin.svg" },
		],
	});
	assertEquals(gwaInfo(deploy, "admin", false).dev, false);
});

Deno.test("route - /api is the server's, /<app>/ that app's, / the first app, the rest nobody's", () => {
	const deploy = parseDeploy(VALID);
	for (const [path, expected] of [
		["/", { kind: "redirect", to: "/web/" }],
		["/admin", { kind: "redirect", to: "/admin/" }],
		["/admin/", { kind: "app", name: "admin" }],
		["/admin/users/7", { kind: "app", name: "admin" }],
		["/administrator/", { kind: "none" }], // whole segments only
		["/blog/", { kind: "none" }],
		[API_PREFIX, { kind: "api", path: "/" }],
		[`${API_PREFIX}/health`, { kind: "api", path: "/health" }],
		[`${API_PREFIX}/operations/a/b`, { kind: "api", path: "/operations/a/b" }],
		[`${API_PREFIX}ary`, { kind: "none" }],
	] as const) {
		assertEquals(route(deploy, path), expected, path);
	}
});
