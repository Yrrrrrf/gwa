// State shared by every GWA app open in the browser. All apps live on one origin (deploy.toml),
// so they share localStorage (the value survives and a newly opened app starts from it) and
// BroadcastChannel (a change in one tab reaches the others at once, whatever their framework).

export interface SharedState<T> {
	readonly value: T;
	set(next: T): void;
	/** Stops listening to other tabs (tests; a page's store lives as long as the page). */
	close(): void;
}

/** The channel every app listens to; messages are `{ key, value }`. */
export const SHARED_CHANNEL = "gwa:shared";
const storageKey = (key: string) => `gwa:${key}`;

function readStored<T>(key: string, fallback: T): T {
	try {
		const raw = globalThis.localStorage?.getItem(storageKey(key));
		return raw === null || raw === undefined
			? fallback
			: (JSON.parse(raw) as T);
	} catch {
		return fallback; // no storage (private mode, server) or a value from an older shape
	}
}

export function createSharedState<T>(key: string, initial: T): SharedState<T> {
	let value = $state<T>(readStored(key, initial));
	const channel =
		typeof BroadcastChannel === "undefined"
			? undefined
			: new BroadcastChannel(SHARED_CHANNEL);
	const onMessage = (event: MessageEvent) => {
		const data = event.data as { key?: string; value?: T } | null;
		if (data?.key === key) value = data.value as T;
	};
	channel?.addEventListener("message", onMessage);

	return {
		get value() {
			return value;
		},
		set(next: T) {
			value = next;
			try {
				globalThis.localStorage?.setItem(storageKey(key), JSON.stringify(next));
			} catch {
				/* storage full or unavailable: the other tabs still get the message */
			}
			channel?.postMessage({ key, value: next });
		},
		close() {
			channel?.removeEventListener("message", onMessage);
			channel?.close();
		},
	};
}

/** The demo: one counter for every app. */
export const sharedCounter: SharedState<number> = createSharedState(
	"counter",
	0,
);
