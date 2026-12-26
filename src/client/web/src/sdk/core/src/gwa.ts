// What every app knows about the GWA it belongs to, injected at build time by
// config/app.config.ts (from the deploy.toml files) as the constant __GWA__.
// Each app lives at /<name>/: on its own port in dev, on the one public origin in production.

export type GwaEnvironment = "dev" | "demo" | "prod";
export type GwaTarget = "web" | "webview";

export interface GwaAppInfo {
	readonly name: string;
	/** Its `vite dev` port. */
	readonly port: number;
	/** Where the app is served: "/<name>/" (or full public URL in a native webview). */
	readonly base: string;
	/** <base><name>.svg, served by that app. */
	readonly logo: string;
}

export interface GwaInfo {
	/** The app this build is. */
	readonly self: string;
	/** true under `vite dev` (and tests): every app on its own port. */
	readonly dev: boolean;
	/** Every app, in client/deploy.toml order. */
	readonly apps: readonly GwaAppInfo[];
	/** The API's path on this app's origin ("/api", or full public URL in a native webview). */
	readonly api: string;
	/** Optional runtime environment when explicitly overridden (`dev` | `demo` | `prod`). */
	readonly env?: GwaEnvironment;
	/** Optional packaging target (`web` | `webview`). */
	readonly target?: GwaTarget;
}

// A build-time constant, not an import.meta.env key: Vitest backs import.meta.env with the shared
// process environment, where one app's value would leak into another app's tests.
declare const __GWA__: string | undefined;

// `typeof` is safe where nothing was injected (plain Deno): it is then "undefined".
const injectedInfo = (): string | undefined =>
	typeof __GWA__ === "string" ? __GWA__ : undefined;

/** The injected GwaInfo (a JSON string from the build); `injected` is for tests and non-Vite runtimes. */
export function gwa(
	injected: GwaInfo | string | undefined = injectedInfo(),
): GwaInfo {
	let info: GwaInfo | undefined;
	try {
		info =
			typeof injected === "string"
				? (JSON.parse(injected) as GwaInfo)
				: injected;
	} catch {
		info = undefined;
	}
	if (!info?.apps?.some((app) => app.name === info.self))
		throw new Error(
			"Missing GWA info: build the app through config/app.config.ts, which reads the deploy.toml files",
		);
	return info;
}

/** Effective runtime environment (`dev` | `demo` | `prod`). */
export const gwaEnv = (info: GwaInfo = gwa()): GwaEnvironment =>
	info.env ?? (info.dev ? "dev" : "prod");

/** This app's entry (its base and logo). */
export const selfApp = (info: GwaInfo = gwa()): GwaAppInfo =>
	info.apps.find((app) => app.name === info.self) as GwaAppInfo;
