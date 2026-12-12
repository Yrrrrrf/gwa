// What every app knows about the GWA it belongs to, injected at build time by
// config/app.config.ts (from deploy.toml) as the constant __GWA__.
// Each app lives at /<name>/: on its own port in dev, on the one public origin in production.

export interface GwaAppInfo {
	readonly name: string;
	/** Its `vite dev` port. */
	readonly port: number;
	/** Where the app is served: "/<name>/". */
	readonly base: string;
	/** <base><name>.svg, served by that app. */
	readonly logo: string;
}

export interface GwaInfo {
	/** The app this build is. */
	readonly self: string;
	/** true under `vite dev` (and tests): every app on its own port. */
	readonly dev: boolean;
	/** Every app, in deploy.toml order. */
	readonly apps: readonly GwaAppInfo[];
	/** The API's path on this app's origin ("/api"). */
	readonly api: string;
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
			"Missing GWA info: build the app through config/app.config.ts, which reads deploy.toml",
		);
	return info;
}

/** This app's entry (its base and logo). */
export const selfApp = (info: GwaInfo = gwa()): GwaAppInfo =>
	info.apps.find((app) => app.name === info.self) as GwaAppInfo;

/** Every other app, in deploy.toml order: the app buttons. */
export const otherApps = (info: GwaInfo = gwa()): readonly GwaAppInfo[] =>
	info.apps.filter((app) => app.name !== info.self);

/** The page's address, as much of it as links need. */
export type PageHost = Pick<Location, "protocol" | "hostname">;

/**
 * Where another app is, seen from this page. Production: its path on this same origin.
 * Dev: its own port on this page's host (so it also works from a phone on the LAN).
 */
export function appUrl(
	app: GwaAppInfo,
	info: GwaInfo = gwa(),
	page: PageHost | undefined = globalThis.location,
): string {
	if (!info.dev || !page) return app.base;
	return `${page.protocol}//${page.hostname}:${app.port}${app.base}`;
}

/** What an app's <base>version.json says when it is up. */
export interface AppVersion {
	readonly name: string;
	readonly version: string;
}

/** Fetches <app url>version.json: the app's version when it is served, null when it is not. */
export async function probeApp(
	url: string,
	name: string,
	fetchFn: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<AppVersion | null> {
	try {
		const response = await fetchFn(`${url}version.json`, { cache: "no-store" });
		if (!response.ok) return null;
		const body = (await response.json()) as Partial<AppVersion>;
		// A fallback page (an SPA's index.html) or another app's file is not this app.
		return body.name === name && typeof body.version === "string"
			? { name: body.name, version: body.version }
			: null;
	} catch {
		return null;
	}
}
