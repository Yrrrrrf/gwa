/**
 * Scaffolds src/apps/<name> from src/apps/svelte (the base app) and initializes it.
 *
 * Usage:
 *   deno task new-app <name> [--description "..."] [--host <subdomain> | --local]
 *
 * Copies src/apps/svelte, then renames what belongs to the app, not to its framework:
 *   - deno.json: name @apps/<name>, version 0.0.1, description
 *   - logo: src/lib/assets/svelte.svg → <name>.svg, and every "/svelte.svg" reference
 *   - tests: the expected package name @apps/svelte → @apps/<name>
 * Deploys it: adds `<name> = "<host>"` to [apps] in deploy.toml (host defaults to the API's
 * prefix + name, e.g. gwa-api → gwa-<name>); --local leaves it out, so it stays local only.
 * Then links the new workspace member (deno install) and runs svelte-kit sync.
 * Every recipe (just run/types/test/build) discovers src/apps/* on its own.
 */

import { DEPLOY_FILE, loadDeploy, origin } from "../src/config/deploy.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const APPS = `${ROOT}src/apps`;
const BASE = "svelte"; // the app every new app starts from
const SKIP = new Set(["node_modules", ".svelte-kit", ".vite", "dist", "build"]);
const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/; // same rule as build/<app>/

function fail(message: string): never {
	console.error(`❌ ${message}`);
	console.error(
		'Usage: deno task new-app <name> [--description "..."] [--host <subdomain> | --local]',
	);
	Deno.exit(1);
}

function parse(args: string[]) {
	let name: string | undefined;
	let description: string | undefined;
	let host: string | undefined;
	let local = false;
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === "--description")
			description = args[++i] ?? fail("--description needs a value");
		else if (arg === "--host") host = args[++i] ?? fail("--host needs a value");
		else if (arg === "--local") local = true;
		else if (arg.startsWith("-")) fail(`Unknown option ${arg}`);
		else if (name === undefined) name = arg;
		else fail(`Unexpected argument ${arg}`);
	}
	if (!name) fail("Application name is required.");
	const normalized = name
		.trim()
		.toLowerCase()
		.replace(/^@apps\//, "")
		.replace(/[\s_]+/g, "-");
	if (!NAME.test(normalized))
		fail(
			`"${name}" is not a valid app name (lowercase letters, digits, single hyphens).`,
		);
	if (local && host) fail("--host and --local exclude each other.");
	return { name: normalized, description, host, local };
}

async function exists(path: string) {
	try {
		await Deno.lstat(path);
		return true;
	} catch (error) {
		if (error instanceof Deno.errors.NotFound) return false;
		throw error;
	}
}

/** Copies `from` into `to`, skipping generated folders; returns the copied file paths. */
async function copy(from: string, to: string, files: string[] = []) {
	await Deno.mkdir(to, { recursive: true });
	for await (const entry of Deno.readDir(from)) {
		if (SKIP.has(entry.name)) continue;
		const source = `${from}/${entry.name}`;
		const target = `${to}/${entry.name}`;
		if (entry.isDirectory) await copy(source, target, files);
		else if (entry.isFile) {
			await Deno.copyFile(source, target);
			files.push(target);
		}
	}
	return files;
}

/** deploy.toml with `name = "host"` appended to the [apps] table (comments and layout kept), validated. */
function withApp(name: string, host: string) {
	const lines = Deno.readTextFileSync(DEPLOY_FILE).split("\n");
	const start = lines.findIndex((line) => line.trim() === "[apps]");
	if (start < 0) fail("deploy.toml has no [apps] table.");
	let end = lines.findIndex(
		(line, i) => i > start && line.trimStart().startsWith("["),
	);
	if (end < 0) end = lines.length;
	while (end > start + 1 && lines[end - 1].trim() === "") end--;
	lines.splice(end, 0, `${name} = "${host}"`);
	const text = lines.join("\n");
	try {
		if (loadDeploy(text).apps[name] === host) return text;
	} catch (error) {
		fail(`--host: ${(error as Error).message}`);
	}
	fail("could not add the app to deploy.toml.");
}

async function run(cwd: string, ...args: string[]) {
	const { success } = await new Deno.Command(Deno.execPath(), {
		args,
		cwd,
		stdout: "inherit",
		stderr: "inherit",
	}).output();
	if (!success) fail(`deno ${args.join(" ")} failed in ${cwd}`);
}

const { name, description, host: chosen, local } = parse(Deno.args);
const template = `${APPS}/${BASE}`;
const target = `${APPS}/${name}`;
if (await exists(target)) fail(`src/apps/${name} already exists.`);

// Where it will live, checked before anything is written.
const deploy = loadDeploy();
const host = local
	? undefined
	: (chosen ?? `${deploy.api.host.replace(/-api$/, "")}-${name}`);
if (host !== undefined) {
	if (name in deploy.apps) fail(`[apps] in deploy.toml already lists ${name}.`);
	if ([deploy.api.host, ...Object.values(deploy.apps)].includes(host))
		fail(`${origin(deploy, host)} is already taken in deploy.toml.`);
}
const deployText = host === undefined ? undefined : withApp(name, host);

console.log(
	`🚀 Creating @apps/${name} in src/apps/${name} from src/apps/${BASE}...`,
);
const files = await copy(template, target);

// Logo: the file and every reference to it.
const assets = `${target}/src/lib/assets`;
if (await exists(`${assets}/${BASE}.svg`))
	await Deno.rename(`${assets}/${BASE}.svg`, `${assets}/${name}.svg`);
const logo = new RegExp(`(["/])${BASE}\\.svg`, "g"); // "/svelte.svg" and src/lib/assets/svelte.svg
const pkg = new RegExp(`@apps/${BASE}\\b`, "g");
for (const file of files) {
	if (!/\.(ts|svelte|html|css)$/.test(file)) continue;
	const text = await Deno.readTextFile(file);
	const next = text
		.replace(logo, `$1${name}.svg`)
		.replace(pkg, `@apps/${name}`);
	if (next !== text) await Deno.writeTextFile(file, next);
}

// Identity: name and version are the single source for build/<app>/<version>/.
// Only these three values change; the rest of the file keeps its layout.
const manifestPath = `${target}/deno.json`;
const values: Record<string, string> = {
	name: `@apps/${name}`,
	version: "0.0.1",
	description:
		description ??
		`${name.charAt(0).toUpperCase()}${name.slice(1)} app for GWA Client`,
};
let manifest = await Deno.readTextFile(manifestPath);
for (const [key, value] of Object.entries(values)) {
	const field = new RegExp(`^(\\t"${key}": )"(?:[^"\\\\]|\\\\.)*"`, "m");
	if (!field.test(manifest))
		fail(`src/apps/${BASE}/deno.json has no top-level "${key}"`);
	manifest = manifest.replace(field, `$1${JSON.stringify(value)}`);
}
if (JSON.parse(manifest).name !== values.name)
	fail("could not rename deno.json");
await Deno.writeTextFile(manifestPath, manifest);

if (host !== undefined && deployText !== undefined) {
	await Deno.writeTextFile(DEPLOY_FILE, deployText);
	console.log(`🌐 Deploys to ${origin(deploy, host)} (deploy.toml)`);
} else console.log("🏠 Local only: not added to deploy.toml");

console.log("🔗 Linking the workspace member...");
await run(`${ROOT}src`, "install", "--quiet"); // next to src/deno.json
console.log("🧭 Syncing SvelteKit...");
await run(target, "run", "-A", "npm:@sveltejs/kit/svelte-kit", "sync");

console.log(`
✅ @apps/${name} is ready in src/apps/${name}

Next steps:
  just run          pick ${name} to start the dev server
  just types        type-check (finds src/apps/* by itself)
  just test         run the tests
  just build        → build/${name}/0.0.1/spa/`);
