/**
 * Scaffolds apps/<name> from apps/svelte (the base app) and initializes it.
 *
 * Usage:
 *   deno task new-app <name> [--description "..."]
 *
 * Copies apps/svelte, then renames what belongs to the app, not to its framework:
 *   - deno.json: name @apps/<name>, version 0.0.1, description
 *   - logo: src/lib/assets/svelte.svg → <name>.svg, and every "/svelte.svg" reference
 *   - tests: the expected package name @apps/svelte → @apps/<name>
 * Then links the new workspace member (deno install) and runs svelte-kit sync.
 * Every recipe (just run/types/test/build) discovers apps/* on its own.
 */

const ROOT = new URL("..", import.meta.url).pathname;
const APPS = `${ROOT}apps`;
const BASE = "svelte"; // the app every new app starts from
const SKIP = new Set(["node_modules", ".svelte-kit", ".vite", "dist", "build"]);
const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/; // same rule as build/<app>/ and the old native runner

function fail(message: string): never {
	console.error(`❌ ${message}`);
	console.error('Usage: deno task new-app <name> [--description "..."]');
	Deno.exit(1);
}

function parse(args: string[]) {
	let name: string | undefined;
	let description: string | undefined;
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === "--description")
			description = args[++i] ?? fail("--description needs a value");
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
	return { name: normalized, description };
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

async function run(cwd: string, ...args: string[]) {
	const { success } = await new Deno.Command(Deno.execPath(), {
		args,
		cwd,
		stdout: "inherit",
		stderr: "inherit",
	}).output();
	if (!success) fail(`deno ${args.join(" ")} failed in ${cwd}`);
}

const { name, description } = parse(Deno.args);
const template = `${APPS}/${BASE}`;
const target = `${APPS}/${name}`;
if (await exists(target)) fail(`apps/${name} already exists.`);

console.log(`🚀 Creating @apps/${name} in apps/${name} from apps/${BASE}...`);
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
const manifest = JSON.parse(await Deno.readTextFile(`${target}/deno.json`));
manifest.name = `@apps/${name}`;
manifest.version = "0.0.1";
manifest.description =
	description ??
	`${name.charAt(0).toUpperCase()}${name.slice(1)} app for GWA Client`;
await Deno.writeTextFile(
	`${target}/deno.json`,
	`${JSON.stringify(manifest, null, "\t")}\n`,
);

console.log("🔗 Linking the workspace member...");
await run(ROOT, "install", "--quiet");
console.log("🧭 Syncing SvelteKit...");
await run(target, "run", "-A", "npm:@sveltejs/kit/svelte-kit", "sync");

console.log(`
✅ @apps/${name} is ready in apps/${name}

Next steps:
  just run          pick ${name} to start the dev server
  just types        type-check (finds apps/* by itself)
  just test         run the tests
  just build        → build/${name}/0.0.1/spa/`);
