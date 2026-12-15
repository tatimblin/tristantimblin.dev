// zsh-autosuggestions on the prompt line: as a question is typed, the rest
// of the first suggestion it begins is drawn dim after it; → or Tab at the
// end of the line takes it. Over the input, in its font: a hidden copy of
// what's typed, then the rest, so the rest starts where the caret is.
// Hidden when the line has scrolled sideways (it would no longer line up).

import { el } from "./dom";

/** The rest of the first candidate `typed` begins (any case), or null. */
export function completionFor(typed: string, candidates: readonly string[]): string | null {
	if (!typed.trim()) return null;
	const t = typed.toLowerCase();
	const hit = candidates.find((c) => c.length > typed.length && c.toLowerCase().startsWith(t));
	return hit ? hit.slice(typed.length) : null;
}

export interface Ghost {
	/** Draws it again (the line changed under it: cleared, or the page's
	 *  stage or state did). */
	refresh(): void;
}

/** The ghost for `input`, drawn into `over`. `candidates`: the questions it
 *  may complete; `on`: whether it may show now. */
export function ghost(input: HTMLInputElement, over: HTMLElement, candidates: () => readonly string[], on: () => boolean, signal: AbortSignal): Ghost {
	let rest: string | null = null;
	const refresh = () => {
		const atEnd = input.selectionStart === input.value.length && input.selectionEnd === input.value.length;
		rest = on() && atEnd && document.activeElement === input ? completionFor(input.value, candidates()) : null;
		if (rest && input.scrollWidth > input.clientWidth) rest = null;
		if (!rest) return over.replaceChildren();
		const typed = el("span", "chat-ghost__typed", input.value);
		over.replaceChildren(typed, rest);
	};
	for (const type of ["input", "focus", "blur", "select", "keyup"] as const) input.addEventListener(type, refresh, { signal });
	input.addEventListener(
		"keydown",
		(e) => {
			if (!rest || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || (e.key !== "Tab" && e.key !== "ArrowRight")) return;
			e.preventDefault();
			input.value += rest;
			input.dispatchEvent(new Event("input", { bubbles: true }));
		},
		{ signal },
	);
	return { refresh };
}
