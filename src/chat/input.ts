// The prompt line: a real <form> with a labelled <input>, styled as the
// terminal's `you@tristan ~ $` line. Enter submits; ↑ and ↓ walk the
// questions asked, as a shell's history does.
//
// While an answer is drawn the prompt is hidden, as a shell's is while a
// command runs, but the input stays editable and focused: the visitor can
// type ahead, and Enter queues that question (dimmed until it runs; a later
// Enter replaces it, and editing it takes it back). Only while a suggestion
// is typed into the line is it read-only.

import { MAX_QUESTION } from "../../worker/src/core/ask";
import { cleanLine } from "../../worker/src/core/sanitize";
import { history } from "./format";

/** idle: the prompt waits. typing: a question is being typed into the line
 *  for the visitor. running: an answer is being drawn. */
export type LineState = "idle" | "typing" | "running";

export interface PromptLine {
	state(s: LineState): void;
	/** Types `q` into the line, `ms` a character, as if the visitor had. */
	type(q: string, wait: (ms: number) => Promise<void>, ms: number): Promise<void>;
	/** The question queued while an answer ran, if any, taken off the line. */
	takeQueued(): string | null;
	/** Focuses the line without scrolling to it. */
	focus(): void;
	readonly input: HTMLInputElement;
}

export function promptLine(form: HTMLFormElement, input: HTMLInputElement, submit: (q: string) => void, signal: AbortSignal): PromptLine {
	const past = history();
	let state: LineState = "idle";
	let queued: string | null = null;
	input.maxLength = MAX_QUESTION;

	const unqueue = () => {
		queued = null;
		form.classList.remove("is-queued");
	};

	form.addEventListener(
		"submit",
		(e) => {
			e.preventDefault();
			if (state === "typing") return;
			// No control, C1 or bidi characters in a question (a joiner is kept,
			// for an emoji typed as a sequence: cleanLine leaves it).
			const q = cleanLine(input.value).trim();
			if (!q) {
				input.value = "";
				return unqueue();
			}
			past.push(q);
			if (state === "running") {
				queued = q;
				input.value = q;
				form.classList.add("is-queued");
				return;
			}
			input.value = "";
			submit(q);
		},
		{ signal },
	);
	input.addEventListener("input", () => queued !== null && unqueue(), { signal });
	input.addEventListener(
		"keydown",
		(e) => {
			if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
			if (state === "typing" || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
			const next = e.key === "ArrowUp" ? past.up(input.value) : past.down();
			if (next === null) return;
			e.preventDefault();
			unqueue();
			input.value = next;
			input.setSelectionRange(next.length, next.length);
		},
		{ signal },
	);

	return {
		input,
		state(s) {
			state = s;
			input.readOnly = s === "typing";
			form.classList.toggle("is-busy", s !== "idle");
			form.classList.toggle("is-running", s === "running");
		},
		async type(q, wait, ms) {
			input.value = "";
			for (const ch of q) {
				input.value += ch;
				await wait(ms);
			}
			past.push(q);
		},
		takeQueued() {
			const q = queued;
			if (q === null) return null;
			unqueue();
			input.value = "";
			return q;
		},
		focus() {
			input.focus({ preventScroll: true });
		},
	};
}
