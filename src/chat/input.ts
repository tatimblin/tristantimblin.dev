// The prompt line: a real <form> with a labelled <input>, styled as the
// terminal's `you@tristan ~ $` line. Enter submits; ↑ and ↓ walk the
// questions asked, as a shell's history does. While an answer is drawn the
// input is read-only (it keeps focus, so a keyboard user stays put), and a
// question a suggestion asks is typed into it first.

import { MAX_QUESTION } from "../../worker/src/core/ask";
import { cleanLine } from "../../worker/src/core/sanitize";
import { history } from "./format";

export interface PromptLine {
	/** Busy: read-only, and Enter does nothing. */
	busy(on: boolean): void;
	/** Types `q` into the line, `ms` a character, as if the visitor had. */
	type(q: string, wait: (ms: number) => Promise<void>, ms: number): Promise<void>;
	/** Focuses the line without scrolling to it. */
	focus(): void;
	readonly input: HTMLInputElement;
}

export function promptLine(form: HTMLFormElement, input: HTMLInputElement, submit: (q: string) => void, signal: AbortSignal): PromptLine {
	const past = history();
	let busy = false;
	input.maxLength = MAX_QUESTION;

	form.addEventListener(
		"submit",
		(e) => {
			e.preventDefault();
			if (busy) return;
			// No control, C1 or bidi characters in a question (a joiner is kept,
			// for an emoji typed as a sequence: cleanLine leaves it).
			const q = cleanLine(input.value).trim();
			input.value = "";
			if (!q) return;
			past.push(q);
			submit(q);
		},
		{ signal },
	);
	input.addEventListener(
		"keydown",
		(e) => {
			if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
			if (busy || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
			const next = e.key === "ArrowUp" ? past.up(input.value) : past.down();
			if (next === null) return;
			e.preventDefault();
			input.value = next;
			input.setSelectionRange(next.length, next.length);
		},
		{ signal },
	);

	return {
		input,
		busy(on) {
			busy = on;
			input.readOnly = on;
			form.classList.toggle("is-busy", on);
		},
		async type(q, wait, ms) {
			input.value = "";
			for (const ch of q) {
				input.value += ch;
				await wait(ms);
			}
			past.push(q);
		},
		focus() {
			input.focus({ preventScroll: true });
		},
	};
}
