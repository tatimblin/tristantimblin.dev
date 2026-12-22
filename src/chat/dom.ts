// The transcript's DOM helpers. Everything from an event goes in as text
// (textContent, text nodes), never as HTML.

import type { Action } from "@whois/chat-protocol/events";
import { visuallyHidden } from "@whois/design-system/dom";

/** What an action does when clicked: asks its question.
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

/** Text only a screen reader hears: the design system's VisuallyHidden, as
 *  the page's own label uses. */
export const hiddenText = (text: string, tag: "span" | "p" = "span") => visuallyHidden({ as: tag }, text);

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

/** An action as its control: a <button> that asks. index.astro draws the
 *  opening's suggestions in the same markup, and the client adopts them
 *  (`onAction`). */
export function actionControl(label: string, action: Action, act: Act, cls: string): HTMLElement {
	const b = el("button", cls, label);
	b.type = "button";
	if (action.prompt !== label) b.title = action.prompt;
	return onAction(b, action, act);
}

/** Makes `b` ask `action` when clicked. */
export function onAction(b: HTMLElement, action: Action, act: Act): HTMLElement {
	b.addEventListener("click", (e) => act(action, byPointer(e) ? b : undefined));
	return b;
}
