import { assert, assertEquals, assertThrows } from "@std/assert";
import {
	API_PREFIX,
	appBase,
	checkApps,
	loadDeploy,
	parseDeploy,
	publicOrigin,
	route,
} from "./deploy.ts";

const VALID = `domain = "example.com"
host = "shop"
home = "web"
apps = ["web", "admin"]
[gateway]
port = 5173
api = "http://127.0.0.1:8080/"
`;

Deno.test("deploy.toml - the real file is valid and every app exists with its logo", () => {
	const deploy = loadDeploy(); // parses, validates, then checks apps/<name>/deno.json and logo
	assert(deploy.apps.includes(deploy.home));
	assertEquals(new URL(publicOrigin(deploy)).protocol, "https:");
});

Deno.test("deploy.toml - a valid file", () => {
	const deploy = parseDeploy(VALID);
	assertEquals(deploy, {
		domain: "example.com",
		host: "shop",
		home: "web",
		apps: ["web", "admin"],
		gateway: { port: 5173, api: "http://127.0.0.1:8080" }, // trailing slash dropped
	});
	assertEquals(publicOrigin(deploy), "https://shop.example.com");
	assertEquals(
		[appBase(deploy, "web"), appBase(deploy, "admin")],
		["/", "/admin/"],
	);
});

Deno.test("deploy.toml - every mistake fails loudly, naming the key", () => {
	for (const [broken, message] of [
		[VALID.replace('"example.com"', '"localhost"'), "domain"],
		[VALID.replace('host = "shop"', 'host = "Shop Front"'), "host"],
		[
			VALID.replace('home = "web"', 'home = "blog"'),
			"home must be one of apps",
		],
		[VALID.replace('["web", "admin"]', "[]"), "at least one app"],
		[VALID.replace('["web", "admin"]', '["web", "web"]'), "unique"],
		[
			VALID.replace('["web", "admin"]', '["web", "api"]'),
			"reserved for the server",
		],
		[VALID.replace('["web", "admin"]', '["web", "Admin"]'), "lowercase name"],
		[VALID.replace("port = 5173", "port = 70000"), "gateway.port"],
		[VALID.replace("port = 5173", 'port = "5173"'), "gateway.port"],
		[
			VALID.replace('"http://127.0.0.1:8080/"', '"127.0.0.1:8080"'),
			"gateway.api",
		],
		[
			VALID.replace('"http://127.0.0.1:8080/"', '"http://127.0.0.1:8080/?x=1"'),
			"gateway.api",
		],
		[`${VALID}[api]\nhost = "x"\n`, "unknown key api"], // the old layout
		[
			VALID.replace("[gateway]", "[gateway]\nhots = 1"),
			"unknown key gateway.hots",
		],
		[VALID.replace(/\[gateway\][\s\S]*/, ""), "[gateway] is required"],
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

Deno.test("route - /api is the server's, /<app>/ is that app's, the rest is home", () => {
	const deploy = parseDeploy(VALID);
	for (const [path, expected] of [
		["/", { kind: "app", name: "web" }],
		["/admin", { kind: "app", name: "admin" }],
		["/admin/users/7", { kind: "app", name: "admin" }],
		["/web/x", { kind: "app", name: "web" }], // home lives at /, so /web/ is a home route
		["/administrator", { kind: "app", name: "web" }], // whole segments only
		[API_PREFIX, { kind: "api", path: "/" }],
		[`${API_PREFIX}/health`, { kind: "api", path: "/health" }],
		[`${API_PREFIX}/operations/a/b`, { kind: "api", path: "/operations/a/b" }],
		[`${API_PREFIX}ary`, { kind: "app", name: "web" }],
	] as const) {
		assertEquals(route(deploy, path), expected, path);
	}
});
