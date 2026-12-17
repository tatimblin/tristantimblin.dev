// The prompt line: a real <form> with a labelled <input>, styled as the
// terminal's `you@tristan ~ $` line. Enter submits; ↑ and ↓ walk the
// questions asked, as a shell's history does.
//
// While an answer is drawn the prompt is hidden, as a shell's is while a
// command runs, but the input stays editable and focused: the visitor can
// type ahead, and Enter queues that question: it moves off the line into a
// dim "next" line above it, and the input clears for more typing. A later
// Enter replaces the queued question; Escape, Backspace on an empty line or
// the line's cancel button drops it. A question goes into the history once,
// when it's asked. Only while a suggestion is typed into the line is it
// read-only.

import { MAX_QUESTION } from "@whois/chat-protocol/events";
import { cleanLine } from "@whois/chat-protocol/sanitize";
import { el, hiddenText } from "./dom";
import { history } from "./format";

/** idle: the prompt waits. typing: a question is being typed into the line
 *  for the visitor. running: an answer is being drawn. */
export type LineState = "idle" | "typing" | "running";

export interface PromptLine {
	state(s: LineState): void;
	/** Types `q` into the line, `ms` a character, as if the visitor had. */
	type(q: string, wait: (ms: number) => Promise<void>, ms: number): Promise<void>;
	/** The question queued while an answer ran, if any, taken off its
	 *  "next" line (and put in the history: it's being asked). */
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

	// The "next" line: the queued question, dim, over the prompt line.
	const nextLine = el("p", "chat-queued");
	nextLine.hidden = true;
	const mark = el("span", "chat-dim", "next ›");
	mark.setAttribute("aria-hidden", "true");
	const text = el("span", "chat-queued-q");
	const cancel = el("button", "chat-queued-cancel", "cancel");
	cancel.type = "button";
	cancel.setAttribute("aria-label", "Cancel the queued question");
	// The input is described by the question, not the button.
	const said = el("span");
	said.id = `${input.id || "chat-q"}-queued`;
	said.append(hiddenText("Asked next: "), mark, " ", text);
	nextLine.append(said, " ", cancel);
	form.before(nextLine);
	signal.addEventListener("abort", () => nextLine.remove());

	// The limit note: a question pasted or typed past MAX_QUESTION is cut
	// there by the input, so say so, dim, under the line. Polite, and there
	// from the start (empty), so the words are heard when they appear.
	const limit = el("p", "chat-limit");
	limit.setAttribute("aria-live", "polite");
	form.after(limit);
	signal.addEventListener("abort", () => limit.remove());
	const LIMIT_TEXT = `questions stop at ${MAX_QUESTION} characters`;
	const checkLimit = () => {
		const at = input.value.length >= MAX_QUESTION;
		if (at === Boolean(limit.textContent)) return;
		limit.textContent = at ? LIMIT_TEXT : "";
	};
	input.addEventListener("input", checkLimit, { signal });

	const setQueued = (q: string | null) => {
		queued = q;
		form.classList.toggle("is-queued", q !== null);
		nextLine.hidden = q === null;
		text.textContent = q ?? "";
		if (q === null) input.removeAttribute("aria-describedby");
		else input.setAttribute("aria-describedby", said.id);
	};
	cancel.addEventListener(
		"click",
		() => {
			setQueued(null);
			input.focus({ preventScroll: true });
		},
		{ signal },
	);

	form.addEventListener(
		"submit",
		(e) => {
			e.preventDefault();
			if (state === "typing") return;
			// No control, C1 or bidi characters in a question (a joiner is kept,
			// for an emoji typed as a sequence: cleanLine leaves it).
			const q = cleanLine(input.value).trim();
			input.value = "";
			checkLimit();
			if (!q) return;
			if (state === "running") return setQueued(q);
			past.push(q);
			submit(q);
		},
		{ signal },
	);
	input.addEventListener(
		"keydown",
		(e) => {
			if (queued !== null && !e.isComposing && (e.key === "Escape" || (e.key === "Backspace" && input.value === ""))) {
				e.preventDefault();
				return setQueued(null);
			}
			if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
			if (state === "typing" || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
			const next = e.key === "ArrowUp" ? past.up(input.value) : past.down();
			if (next === null) return;
			e.preventDefault();
			input.value = next;
			input.setSelectionRange(next.length, next.length);
			checkLimit();
		},
		{ signal },
	);

	// On a phone, the keyboard: once it has opened, the prompt line sits on
	// it, everything above it in view (chat.css hides the suggestions while
	// the line is focused). One scroll for each time the keyboard settles,
	// in the second after focus: Safari parks a focused input high on the
	// screen, past the page's end.
	const vv = globalThis.visualViewport;
	if (vv && matchMedia("(pointer: coarse)").matches) {
		let timer = 0;
		let until = 0;
		const onKeyboard = () => {
			clearTimeout(timer);
			timer = window.setTimeout(() => {
				if (document.activeElement !== input) return;
				const bottom = form.getBoundingClientRect().bottom + window.scrollY;
				window.scrollTo({ top: bottom - vv.height, behavior: "instant" });
			}, 150);
		};
		vv.addEventListener("resize", () => performance.now() < until && onKeyboard(), { passive: true, signal });
		input.addEventListener(
			"focus",
			() => {
				until = performance.now() + 1000;
				onKeyboard();
			},
			{ signal },
		);
	}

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
			setQueued(null);
			past.push(q);
			return q;
		},
		focus() {
			input.focus({ preventScroll: true });
		},
	};
}
