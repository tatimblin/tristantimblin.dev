// The /chat page (src/pages/chat.astro): a transcript styled as a terminal.
// Each question is a turn in a role="log" region (transcript.ts), answered
// from the core's events; the prompt line under it is a real form
// (input.ts); the suggestions sit in a bar below. The opening's events are
// built into the page (ChatElements.opening), so it asks nothing first.
//
// Every answer comes from the /ask Worker (ask.ts), with the conversation's
// state (conversation.ts); one that can't be reached says so (answer.ts).
// The column follows the answer down (follow.ts) and each finished answer is
// said once to a screen reader (announcer.ts). This file wires them: the
// turns, the queue, `clear`, and where the focus goes after an answer.

import { parseEvent, type Action, type AskEvent, type SuggestEvent } from "@whois/chat-protocol/events";
import { announcer } from "./announcer";
import { drawAnswer } from "./answer";
import { askUrl, asker } from "./ask";
import { conversation } from "./conversation";
import { actionControl } from "./dom";
import { followScroll } from "./follow";
import { promptLine } from "./input";
import { transcript, type PromptKind } from "./transcript";

/** What typed at the prompt clears the screen and the conversation. */
export const CLEAR = "clear";
export const isClear = (q: string) => q.trim().toLowerCase() === CLEAR;

/** The opening's events, from the page's JSON. */
function openingEvents(opening: HTMLElement): AskEvent[] {
	try {
		const raw: unknown = JSON.parse(opening.textContent ?? "");
		return Array.isArray(raw) ? raw.map(parseEvent).filter((e) => e !== null) : [];
	} catch {
		return [];
	}
}

export interface ChatElements {
	/** The scrolling column the log and the prompt line sit in. */
	scroller: HTMLElement;
	log: HTMLElement;
	form: HTMLFormElement;
	input: HTMLInputElement;
	suggestBar: HTMLElement;
	/** A visually hidden status region: each finished answer, said once. */
	status: HTMLElement;
	/** The opening's events, as JSON, built into the page; its
	 *  data-stickers, the drawings stickers may use. */
	opening: HTMLElement;
}

/** Starts the chat in the page's elements. Returns a function that tears it
 *  down, for when the page is swapped away. */
export async function start({ scroller, log, form, input, suggestBar, status, opening }: ChatElements): Promise<() => void> {
	let stopped = false;
	const isStopped = () => stopped;
	const abort = new AbortController();
	const { signal } = abort;
	const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
	const wait = (ms: number) => (reduceMotion || stopped ? Promise.resolve() : new Promise<void>((r) => setTimeout(r, ms)));
	// A mouse or trackpad: focusing the prompt line pops no keyboard.
	const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;

	const scroll = followScroll(scroller, log, signal);
	const { changed } = scroll;
	const announce = announcer(status);
	const talk = conversation();
	const ask = asker(askUrl(), signal);

	const setSuggestions = (s: SuggestEvent) => {
		// The same set again: keep the buttons, and the focus on one.
		const key = JSON.stringify(s.items.map((i) => [i.label, i.action]));
		if (suggestBar.dataset.key === key) return;
		suggestBar.dataset.key = key;
		suggestBar.replaceChildren(...s.items.map((item) => actionControl(item.label, item.action, act, "chat-suggestion")));
	};

	const chat = transcript(log, {
		act: (a, clicked) => act(a, clicked),
		wait,
		suggest: setSuggestions,
		changed,
		stickers: new Set<string>(JSON.parse(opening.dataset.stickers ?? "[]")),
	});

	const line = promptLine(form, input, (q) => void submit(q), signal);
	let busy = false;

	/** From a question's first moment (a suggestion's typing included) to
	 *  its answer's end: suggestions are ignored and the log is busy. */
	const begin = () => {
		busy = true;
		log.setAttribute("aria-busy", "true");
	};

	/** Focus that fell to the page (a suggestion bar redrawn), or that a
	 *  mouse click left on a button, goes back to the prompt line, where a
	 *  keyboard did nothing to pop. On a touch screen that would pop the
	 *  keyboard: focus that fell goes to the first new suggestion after a key
	 *  pressed one, else to the bar itself. */
	const refocus = (clicked?: HTMLElement) => {
		const at = document.activeElement;
		const fell = !at || at === document.body;
		if (finePointer) {
			if (fell || (clicked && (at === clicked || !clicked.isConnected))) line.focus();
		} else if (fell) {
			const first = clicked ? null : suggestBar.querySelector<HTMLElement>("button, a");
			if (first) first.focus({ preventScroll: true });
			else {
				suggestBar.tabIndex = -1;
				suggestBar.focus({ preventScroll: true });
			}
		}
	};

	/** One turn: the question echoed, its answer drawn (the opening, q null,
	 *  from the page; a question from the Worker), then the question queued
	 *  meanwhile, if any, or the prompt back. The opening isn't said aloud:
	 *  it's the page's first content, read like the rest. `clicked` is the
	 *  control a pointer pressed to ask it: on a mouse, the prompt line takes
	 *  the focus back from it at the end, so the next question can be typed
	 *  (a keyboard's activation keeps its focus where it was). */
	const turnFor = async (q: string | null, prompt: PromptKind, typeMs = 0, clicked?: HTMLElement) => {
		begin();
		line.state("running");
		scroll.resume();
		try {
			const turn = await chat.turn(q ?? "whoami", prompt, typeMs);
			try {
				if (q !== null) await drawAnswer(turn, ask(q, talk.get()), talk, isStopped);
				else {
					try {
						for (const e of openingEvents(opening)) await turn.draw(e);
					} catch {
						turn.note("(something went wrong drawing that answer)");
					}
				}
			} finally {
				const words = turn.end();
				if (!stopped && q !== null) announce.say(words);
			}
		} finally {
			if (!stopped) {
				const queued = line.takeQueued();
				const clears = queued !== null && isClear(queued);
				const next = clears ? null : queued;
				if (clears) clear();
				if (next !== null) void turnFor(next, "you");
				else {
					log.setAttribute("aria-busy", "false");
					line.state("idle");
					busy = false;
					changed();
					refocus(clicked);
				}
			}
		}
	};
	/** `clear`: the screen and the conversation, as a terminal's clear does. */
	const clear = () => {
		talk.set(null);
		log.replaceChildren();
		announce.now("Cleared. A new conversation starts with the next question.");
		changed();
	};
	const submit = (q: string) => {
		if (busy) return;
		if (isClear(q)) return clear();
		return turnFor(q, "you");
	};

	/** Types a question into the prompt line, as if the visitor had, and asks it. */
	const run = async (q: string, clicked?: HTMLElement) => {
		if (busy) return;
		begin();
		line.state("typing");
		try {
			await line.type(q, wait, 16);
		} finally {
			input.value = "";
		}
		if (!stopped) await turnFor(q, "you", 0, clicked);
	};

	/** Does what a heading phrase or a suggestion says: asks its question. */
	function act(a: Action, clicked?: HTMLElement) {
		void run(a.prompt, clicked);
	}

	const stop = () => {
		if (stopped) return;
		stopped = true;
		abort.abort();
		suggestBar.replaceChildren();
		delete suggestBar.dataset.key;
		announce.now("");
		log.replaceChildren();
	};

	// The opening: `$ whoami` typed, then what the core says first. Not
	// awaited, so the page can tear it down partway.
	void turnFor(null, "shell", 40);
	return stop;
}
