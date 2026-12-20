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
	upstream,
} from "./deploy.ts";

import { VALID } from "./fixture.ts";

Deno.test("dev.bind is shared by the proxy and server", () => {
	const withHost = (bind: string) =>
		parseDeploy(VALID.replace("dev = {", `dev = { bind = "${bind}",`));
	assertEquals(
		upstream(withHost("192.168.1.20").dev),
		"http://192.168.1.20:8080",
	);
	for (const invalid of [
		"8.8.8.8",
		"0.0.0.0",
		"192.168.999.999",
		"10.01.2.3",
	]) {
		assertThrows(() => withHost(invalid), Error, "dev.bind");
	}
});
Deno.test("deploy.toml - the real file is valid and every app exists with its logo", () => {
	const deploy = loadDeploy(); // parses, validates, then checks apps/<name>/deno.json and logo
	assertEquals(new URL(publicOrigin(deploy)).protocol, "https:");
});

Deno.test("deploy.toml - a valid file: apps in order, with their ports", () => {
	const deploy = parseDeploy(VALID);
	assertEquals(deploy, {
		domain: "example.com",
		host: "shop",
		dev: { http: 8080, db: 8000, grpc: 50051 },
		prod: { http: 8180, db: 8100, grpc: 51051 },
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
		[VALID.replace("db = 8100", "db = 8180"), "already used"],
		["services = {}\n" + VALID, "unknown key services"],
		["database = {}\n" + VALID, "unknown key database"],
		[VALID.replace("grpc = 50051", "grpc = 5174"), "already used"],
		[VALID.replace(/\[apps\][\s\S]*/, ""), "[apps] must"],
		[VALID.replace(/web = 5173\nadmin = 5174/, ""), "[apps] must"],
		[VALID.replace("admin = 5174", "Admin = 5174"), "lowercase name"],
		[VALID.replace("admin = 5174", "api = 5174"), "reserved for the server"],
		[
			VALID.replace("admin = 5174", "admin = 70000"),
			"apps.admin must be a port",
		],
		[
			VALID.replace("admin = 5174", 'admin = "5174"'),
			"apps.admin must be a port",
		],
		[
			VALID.replace("admin = 5174", "admin = 5173"),
			"port 5173 is already used by apps.web",
		],
		[
			VALID.replace("admin = 5174", "admin = 8080"),
			"port 8080 is already used by dev.http",
		],
		[
			VALID.replace(/\[apps\][\s\S]*/, 'apps = ["web", "admin"]\n'),
			"[apps] must",
		], // a list: no ports
		[`${VALID}home = "web"\n`, "apps.home must be a port"], // below [apps]: an app entry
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
		[
			`${API_PREFIX}/operations/a/b`,
			{
				kind: "api",
				path: "/operations/a/b",
			},
		],
		[`${API_PREFIX}ary`, { kind: "none" }],
	] as const) {
		assertEquals(route(deploy, path), expected, path);
	}
});

Deno.test("CLI and Pi export use the same manifest without a web checkout", async () => {
	const dir = await Deno.makeTempDir();
	try {
		await Deno.mkdir(`${dir}/config`);
		for (const file of ["resolve.ts", "deploy.ts", "paths.ts", "validate.ts"]) {
			await Deno.copyFile(
				new URL(`../../../../config/${file}`, import.meta.url),
				`${dir}/config/${file}`,
			);
		}
		// The first candidate after admin is reserved by the HTTP server.
		await Deno.writeTextFile(
			`${dir}/deploy.toml`,
			VALID.replace("8080", "5175"),
		);
		const run = (...args: string[]) =>
			new Deno.Command(Deno.execPath(), {
				cwd: dir,
				args: [
					"run",
					"--no-config",
					"--allow-read",
					"config/resolve.ts",
					...args,
				],
			}).output();
		const read = async (...args: string[]) => {
			const { success, stdout, stderr } = await run(...args);
			assertEquals(success, true, new TextDecoder().decode(stderr));
			return JSON.parse(new TextDecoder().decode(stdout));
		};
		assertEquals(await read("new-app", "notes"), 5176);
		assertEquals((await run("new-app", "notes", "5175")).success, false);
		assertEquals((await run("new-app", "api")).success, false);
		const deploy = parseDeploy(VALID);
		const pi = await read("pi");
		assertEquals(pi.surfaces, await read("apps"));
		assertEquals(pi.apiPrefix, API_PREFIX);
		assertEquals(`https://${pi.host}`, publicOrigin(deploy));
		assertEquals(
			[pi.httpPort, pi.grpcPort, pi.dbPort],
			[deploy.prod.http, deploy.prod.grpc, deploy.prod.db],
		);
	} finally {
		await Deno.remove(dir, { recursive: true });
	}
});
