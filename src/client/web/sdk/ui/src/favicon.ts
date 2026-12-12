/// <reference lib="dom" />

/**
 * Points the page's favicon at `href`, a path from the app's assets dir
 * (`src/lib/assets/`, served at "/"), e.g. `setFavicon("/react.svg")`.
 * Reuses the existing `<link rel="icon">` or adds one; call it again to swap icons.
 */
export function setFavicon(href: string, doc: Document = document): void {
	const link =
		doc.querySelector<HTMLLinkElement>('link[rel="icon"]') ??
		doc.head.appendChild(doc.createElement("link"));
	link.rel = "icon";
	link.href = href;
}
