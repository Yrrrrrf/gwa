import { assertEquals } from "@std/assert";
import { setFavicon } from "./favicon.ts";

// Just enough of `document` for setFavicon: one <head> holding plain link objects.
function fakeDocument() {
	const head: { rel?: string; href?: string }[] = [];
	const doc = {
		head: { appendChild: <T>(el: T) => (head.push(el as never), el) },
		createElement: () => ({}),
		querySelector: () => head.find((el) => el.rel === "icon") ?? null,
	} as unknown as Document;
	return { doc, head };
}

Deno.test("setFavicon - adds a <link rel=icon> when the page has none", () => {
	const { doc, head } = fakeDocument();
	setFavicon("/react.svg", doc);
	assertEquals(head, [{ rel: "icon", href: "/react.svg" }]);
});

Deno.test("setFavicon - reuses the same link when called again", () => {
	const { doc, head } = fakeDocument();
	setFavicon("/react.svg", doc);
	setFavicon("/vue.svg", doc);
	assertEquals(head, [{ rel: "icon", href: "/vue.svg" }]);
});
