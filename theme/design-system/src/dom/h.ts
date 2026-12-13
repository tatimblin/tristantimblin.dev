// The runtime twins' one helper: an element from a tag, its attributes and
// its children. Strings go in as text nodes (append), never as HTML, so a
// twin is safe to feed what arrived in an event.

/** An attribute's value: a string or number is set, `true` is set empty,
 *  and `false`, null or undefined leave it off (as Astro renders them). */
export type AttrValue = string | number | boolean | null | undefined;
export type Attrs = { [name: string]: AttrValue };
export type Child = Node | string | null | undefined | false;

export function h(tag: string, attrs: Attrs = {}, ...children: Child[]): HTMLElement {
	const n = document.createElement(tag);
	for (const [name, v] of Object.entries(attrs)) {
		if (v === undefined || v === null || v === false || (name === "class" && v === "")) continue;
		n.setAttribute(name, v === true ? "" : String(v));
	}
	for (const c of children) if (c !== null && c !== undefined && c !== false) n.append(c);
	return n;
}
