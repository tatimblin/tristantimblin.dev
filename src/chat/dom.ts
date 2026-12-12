// The transcript's DOM helpers. Everything from an event goes in as text
// (textContent, text nodes), never as HTML.

import type { Action } from "../../worker/src/core/events";
import { safeHref } from "./format";

/** What an action does when clicked: asks its question, or opens its link. */
export type Act = (a: Action) => void;

/** An element with a class and, optionally, text. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
	const n = document.createElement(tag);
	if (cls) n.className = cls;
	if (text !== undefined) n.textContent = text;
	return n;
}

/** A link that opens in a new tab, or null for anything but https. */
export function linkTo(href: string | undefined, cls: string, text: string): HTMLAnchorElement | null {
	const safe = safeHref(href);
	if (!safe) return null;
	const a = el("a", cls, text);
	a.href = safe;
	a.target = "_blank";
	a.rel = "noopener noreferrer";
	return a;
}

/** An action as its control: a <button> that asks, or a link that opens.
 *  An `open` with a link that isn't https is plain text. */
export function actionControl(label: string, action: Action, act: Act, cls: string): HTMLElement {
	if (action.type === "open") return linkTo(action.href, cls, label) ?? el("span", "", label);
	const b = el("button", cls, label);
	b.type = "button";
	if (action.prompt !== label) b.title = action.prompt;
	b.addEventListener("click", () => act(action));
	return b;
}
