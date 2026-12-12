import { afterEach, describe, expect, it } from "vite-plus/test";
import { createSharedState } from "./shared.svelte.ts";

// Two stores with one key stand for two apps in two tabs: they share storage and the channel.
const open: { close(): void }[] = [];
const store = <T>(key: string, initial: T) => {
	const s = createSharedState(key, initial);
	open.push(s);
	return s;
};
const nextMessage = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("createSharedState", () => {
	afterEach(() => {
		open.splice(0).forEach((s) => s.close());
		globalThis.localStorage?.clear();
	});

	it("starts from the initial value, then from what another app stored", () => {
		const react = store("count-a", 0);
		expect(react.value).toBe(0);
		react.set(5);
		if (globalThis.localStorage) expect(store("count-a", 0).value).toBe(5);
	});

	it("a change in one app reaches the others, and only for the same key", async () => {
		const react = store("count-b", 0);
		const vue = store("count-b", 0);
		const other = store("theme", "light");
		react.set(3);
		await nextMessage();
		expect(vue.value).toBe(3);
		expect(other.value).toBe("light");
		vue.set(4);
		await nextMessage();
		expect(react.value).toBe(4);
	});

	it("a closed store stops following the others", async () => {
		const react = store("count-c", 0);
		const vue = store("count-c", 0);
		vue.close();
		react.set(9);
		await nextMessage();
		expect(vue.value).toBe(0);
	});
});
