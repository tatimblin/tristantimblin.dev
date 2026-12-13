// The transcript's DOM helpers. Everything from an event goes in as text
// (textContent, text nodes), never as HTML.

import type { Action } from "../../worker/src/core/events";
import { safeHref } from "./format";

/** What an action does when clicked: asks its question, or opens its link.
 *  `clicked` is the control, when a pointer (mouse, pen, a tap) pressed it,
 *  and absent when a keyboard did. */
export type Act = (a: Action, clicked?: HTMLElement) => void;

/** Whether a click came from a pointer rather than a key (Enter or Space on
 *  a button fires a click with detail 0 and no pointerType). */
export const byPointer = (e: MouseEvent) => e.detail > 0 || Boolean((e as Partial<PointerEvent>).pointerType);

/** An element with a class and, optionally, text. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
	const n = document.createElement(tag);
	if (cls) n.className = cls;
	if (text !== undefined) n.textContent = text;
	return n;
}

/** Text only a screen reader hears (the design system's visually hidden
 *  class, as the page's own label uses). */
export const hiddenText = (text: string, tag: "span" | "p" = "span") => el(tag, "ds-visually-hidden", text);

/** A link that opens in a new tab, saying so to a screen reader, or null
 *  for anything but https. */
export function linkTo(href: string | undefined, cls: string, text: string): HTMLAnchorElement | null {
	const safe = safeHref(href);
	if (!safe) return null;
	const a = el("a", cls, text);
	a.href = safe;
	a.target = "_blank";
	a.rel = "noopener noreferrer";
	a.append(hiddenText(" (opens in a new tab)"));
	return a;
}

/** What a screen reader would hear of `node`: its text, less anything
 *  hidden from it (aria-hidden, hidden) or only there for it
 *  (.ds-visually-hidden), with runs of space collapsed. */
export function spokenText(node: Node): string {
	const out: string[] = [];
	const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
	for (let t = walker.nextNode(); t; t = walker.nextNode()) {
		if (t.parentElement?.closest('.ds-visually-hidden, [aria-hidden="true"], [hidden]')) continue;
		out.push(t.nodeValue ?? "");
	}
	return out.join("").replace(/\s+/g, " ").trim();
}

/** An action as its control: a <button> that asks, or a link that opens.
 *  An `open` with a link that isn't https is plain text. */
export function actionControl(label: string, action: Action, act: Act, cls: string): HTMLElement {
	if (action.type === "open") return linkTo(action.href, cls, label) ?? el("span", "", label);
	const b = el("button", cls, label);
	b.type = "button";
	if (action.type === "ask" && action.prompt !== label) b.title = action.prompt;
	b.addEventListener("click", (e) => act(action, byPointer(e) ? b : undefined));
	return b;
}
