// The /chat page (src/pages/chat.astro): a transcript styled as a terminal.
// Each question is a turn in a role="log" region (transcript.ts), answered
// from the core's events; the prompt line under it is a real form
// (input.ts); the suggestions sit in a bar below. The opening's events are
// built into the page (ChatElements.opening), so it asks nothing first.
//
// Answers come from the /ask Worker when PUBLIC_ASK_URL is set. Without it,
// or when the Worker can't be reached, the same core runs in the page, which
// answers the suggested questions and says typed ones need the AI (that it
// isn't on, or, with a Worker set, that it couldn't be reached). A Worker
// that doesn't start answering within FIRST_EVENT_MS, or stalls for
// STALL_MS, is given up on, and left alone for DOWN_MS: the page answers
// meanwhile, and says so once.
//
// A conversation: each question goes to the Worker by POST with the state
// its last answer ended with (a `state` event: the transcript the Worker
// signed, worker/src/core/transcript.ts), so a follow-up ("and the week
// before?") is understood. The page keeps the newest state in memory and in
// sessionStorage (so a reload keeps the conversation, and a new tab starts
// one), never reads inside it, and drops it when `clear` is typed at the
// prompt, or when a Worker answer ends without one (it refused the state,
// or it has no key and answers one question at a time). The page's own core
// (no Worker) answers one question at a time and leaves the state alone.
// Leaving the page, or a request superseded, aborts its fetch; the Worker
// then stops the model.

import { REGISTRY } from "../../worker/src/capabilities";
import { ask } from "../../worker/src/core/ask";
import { decodeEvents, parseEvent, type Action, type AskEvent, type SuggestEvent } from "@whois/chat-protocol/events";
import { SignedState } from "@whois/chat-protocol/transcript";
import { actionControl } from "./dom";
import { promptLine } from "./input";
import { localLoad } from "./local";
import { transcript, type PromptKind, type Turn } from "./transcript";

/** The Worker's base URL: PUBLIC_ASK_URL, set at build time. Under
 *  automation (navigator.webdriver) a test may set `window.__chatAskUrl`
 *  first, to stream from a stub (tests/chat.spec.ts); a visitor's page never
 *  reads it. */
const askUrl = () => {
	const test = navigator.webdriver ? (window as { __chatAskUrl?: unknown }).__chatAskUrl : undefined;
	const url = typeof test === "string" ? test : (import.meta.env.PUBLIC_ASK_URL as string | undefined);
	return url?.replace(/\/$/, "") || "";
};
/** How long the page waits for the Worker's first event (it sends `start`
 *  at once) before answering on its own. */
const FIRST_EVENT_MS = 4_000;
/** The longest quiet between two events: past the core's own longest wait
 *  (a model stream's 8s, worker/src/ai/converse.ts IDLE_MS). */
const STALL_MS = 12_000;
/** The most a whole answer may take. */
const ANSWER_MS = 45_000;
/** How long a Worker that failed is left alone before it's tried again. */
const DOWN_MS = 60_000;
/** Until when the Worker counts as down (kept across visits to /chat). */
let downUntil = 0;
/** What a typed question gets from the page's own core when the Worker is
 *  set but couldn't be reached. */
export const UNREACHABLE = "I couldn't reach the AI just now, so I can only answer the suggestions. Try one of them, or ask again in a minute.";
/** The note on the first answer the page gives in the Worker's place. */
export const FALLBACK_NOTE = "(I couldn't reach my server, so this page is answering on its own)";
/** Where the conversation's state is kept for the tab. */
export const STATE_KEY = "chat-state";
/** What typed at the prompt clears the screen and the conversation. */
export const CLEAR = "clear";

/** The conversation's newest state: in memory, and in sessionStorage. */
function conversation() {
	const read = (): SignedState | null => {
		try {
			const raw = sessionStorage.getItem(STATE_KEY);
			const p = raw ? SignedState.safeParse(JSON.parse(raw)) : null;
			return p?.success ? p.data : null;
		} catch {
			return null;
		}
	};
	let state = read();
	return {
		get: () => state,
		set(s: SignedState | null) {
			state = s;
			try {
				if (s) sessionStorage.setItem(STATE_KEY, JSON.stringify(s));
				else sessionStorage.removeItem(STATE_KEY);
			} catch {
				// Storage off or full: memory holds it for the page.
			}
		},
	};
}

/** How close to the bottom (px) still counts as following the answer. */
const FOLLOW_SLACK = 48;

export interface ChatElements {
	/** The scrolling column the log and the prompt line sit in. */
	scroller: HTMLElement;
	log: HTMLElement;
	form: HTMLFormElement;
	input: HTMLInputElement;
	suggestBar: HTMLElement;
	/** A visually hidden status region: each finished answer, said once. */
	status: HTMLElement;
	/** The opening's events, as JSON, built into the page. */
	opening: HTMLElement;
}

/** Starts the chat in the page's elements. Returns a function that tears it
 *  down, for when the page is swapped away. */
export async function start({ scroller, log, form, input, suggestBar, status, opening }: ChatElements): Promise<() => void> {
	let stopped = false;
	const ASK_URL = askUrl();
	const abort = new AbortController();
	const { signal } = abort;
	const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
	const wait = (ms: number) => (reduceMotion || stopped ? Promise.resolve() : new Promise<void>((r) => setTimeout(r, ms)));
	// A mouse or trackpad: focusing the prompt line pops no keyboard.
	const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;

	// Follow the answer down while the visitor is at the bottom; leave them be
	// once they scroll up to read.
	let follow = true;
	// The column's size when last seen: a scroll the browser makes as the
	// column resizes (scroll anchoring, a clamp) isn't the visitor scrolling
	// away, so it leaves `follow` as it was.
	const size = () => `${scroller.clientWidth}x${scroller.clientHeight}`;
	let seen = size();
	// Only a scroll up leaves the answer: the page's own scroll down can be
	// short of a bottom that grew again before its event came.
	let top = scroller.scrollTop;
	scroller.addEventListener(
		"scroll",
		() => {
			const up = scroller.scrollTop < top;
			top = scroller.scrollTop;
			if (size() !== seen) return;
			if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < FOLLOW_SLACK) follow = true;
			else if (up) follow = false;
		},
		{ passive: true, signal },
	);
	const changed = () => {
		if (follow) scroller.scrollTop = scroller.scrollHeight;
	};
	// The window resized (or the keyboard opened, or an image loaded): a
	// visitor at the bottom stays there, with the prompt line in view.
	const resized = new ResizeObserver(() => {
		seen = size();
		changed();
	});
	resized.observe(scroller);
	resized.observe(log);
	signal.addEventListener("abort", () => resized.disconnect());

	const setSuggestions = (s: SuggestEvent) => {
		// The same set again: keep the buttons, and the focus on one.
		const key = JSON.stringify(s.items.map((i) => [i.label, i.action]));
		if (suggestBar.dataset.key === key) return;
		suggestBar.dataset.key = key;
		suggestBar.replaceChildren(...s.items.map((item) => actionControl(item.label, item.action, act, "chat-suggestion")));
	};

	const talk = conversation();
	/** The Worker request in flight, if any. */
	let current: AbortController | undefined;

	const chat = transcript(log, {
		act: (a, clicked) => act(a, clicked),
		wait,
		suggest: setSuggestions,
		changed,
		stickers: REGISTRY.stickers,
	});

	/** The Worker's events for one answer. It throws when the Worker can't
	 *  be reached, doesn't start within FIRST_EVENT_MS, goes quiet for
	 *  STALL_MS (only time spent waiting on the network counts, not the
	 *  drawing), takes past ANSWER_MS in all, or ends without `done`. */
	const remote = async function* (q: string): AsyncGenerator<AskEvent> {
		const ctl = new AbortController();
		// A newer request supersedes this one.
		current?.abort();
		current = ctl;
		const giveUp = () => ctl.abort();
		signal.addEventListener("abort", giveUp, { signal: ctl.signal });
		const total = setTimeout(giveUp, ANSWER_MS);
		let quiet = setTimeout(giveUp, FIRST_EVENT_MS);
		try {
			// By POST, with the conversation so far.
			const res = await fetch(`${ASK_URL}/ask`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ q, ...(talk.get() ? { state: talk.get() } : {}) }),
				signal: ctl.signal,
			});
			if (!res.ok || !res.body) throw new Error(`ask ${res.status}`);
			let done = false;
			for await (const e of decodeEvents(res.body)) {
				clearTimeout(quiet);
				if (e.type === "done") done = true;
				yield e;
				quiet = setTimeout(giveUp, STALL_MS);
			}
			if (!done) throw new Error("ask: the stream ended without done");
		} finally {
			clearTimeout(quiet);
			clearTimeout(total);
			ctl.abort();
			if (current === ctl) current = undefined;
		}
	};

	// The fallback note goes on the first answer the page gives in the
	// Worker's place, and no other.
	let noted = false;
	const noteFallback = (turn: Turn) => {
		if (noted) return;
		noted = true;
		turn.note(FALLBACK_NOTE);
	};

	/** Draws one answer into `turn`: the opening (q null) from the page,
	 *  a question from the Worker if set, else from the page's own core. If
	 *  the Worker fails before drawing anything, the page answers instead;
	 *  if it fails partway, the answer is left as it is with a note, so the
	 *  visitor never sees two answers to one question. A Worker that failed
	 *  is skipped until DOWN_MS has passed. */
	const answer = async (turn: Turn, q: string | null) => {
		const local = () => (q === null ? openingEvents() : ask(q, localLoad, ASK_URL ? { unavailable: UNREACHABLE } : {}));
		if (q !== null && ASK_URL && Date.now() < downUntil) noteFallback(turn);
		else if (q !== null && ASK_URL) {
			try {
				let kept = false;
				for await (const e of remote(q)) {
					if (stopped) return;
					if (e.type === "state") {
						talk.set(e.state);
						kept = true;
						continue;
					}
					await turn.draw(e);
				}
				// An answer with no state: the Worker didn't continue the
				// conversation, so the next question starts a new one.
				if (!kept) talk.set(null);
				return;
			} catch {
				if (stopped) return;
				downUntil = Date.now() + DOWN_MS;
				if (turn.drawn) return turn.note("(the answer broke off)");
				turn.reset();
				noteFallback(turn);
			}
		}
		try {
			for await (const e of local()) {
				if (stopped) return;
				await turn.draw(e);
			}
		} catch {
			turn.note("(something went wrong drawing that answer)");
		}
	};

	/** The opening's events, from the page's JSON. */
	const openingEvents = (): AskEvent[] => {
		try {
			const raw: unknown = JSON.parse(opening.textContent ?? "");
			return Array.isArray(raw) ? raw.map(parseEvent).filter((e) => e !== null) : [];
		} catch {
			return [];
		}
	};

	const line = promptLine(form, input, (q) => void submit(q), signal);
	let busy = false;

	/** Says a finished answer in the status region, once: emptied first, so
	 *  the same words twice are still heard. */
	let saying: ReturnType<typeof setTimeout> | undefined;
	const say = (words: string) => {
		clearTimeout(saying);
		status.textContent = "";
		if (words) saying = setTimeout(() => (status.textContent = `Tristan: ${words}`), 50);
	};

	/** From a question's first moment (a suggestion's typing included) to
	 *  its answer's end: suggestions are ignored and the log is busy. */
	const begin = () => {
		busy = true;
		log.setAttribute("aria-busy", "true");
	};

	/** One turn: the question echoed, its answer drawn, then the question
	 *  queued meanwhile, if any, or the prompt back. The opening isn't said
	 *  aloud: it's the page's first content, read like the rest. `clicked` is
	 *  the control a pointer pressed to ask it: on a mouse, the prompt line
	 *  takes the focus back from it at the end, so the next question can be
	 *  typed (a keyboard's activation keeps its focus where it was). */
	const turnFor = async (q: string | null, prompt: PromptKind, typeMs = 0, clicked?: HTMLElement) => {
		begin();
		line.state("running");
		follow = true;
		try {
			const turn = await chat.turn(q ?? "whoami", prompt, typeMs);
			try {
				await answer(turn, q);
			} finally {
				const words = turn.end();
				if (!stopped && q !== null) say(words);
			}
		} finally {
			if (!stopped) {
				const queued = line.takeQueued();
				const clears = queued !== null && queued.trim().toLowerCase() === CLEAR;
				const next = clears ? null : queued;
				if (clears) clear();
				if (next !== null) void turnFor(next, "you");
				else {
					log.setAttribute("aria-busy", "false");
					line.state("idle");
					busy = false;
					changed();
					// Focus that fell to the page (a suggestion bar redrawn), or that
					// a mouse click left on a button, goes back to the prompt line,
					// where a keyboard did nothing to pop. On a touch screen that
					// would pop the keyboard: focus that fell goes to the first new
					// suggestion after a key pressed one, else to the bar itself.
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
				}
			}
		}
	};
	/** `clear`: the screen and the conversation, as a terminal's clear does. */
	const clear = () => {
		talk.set(null);
		log.replaceChildren();
		say("");
		status.textContent = "Cleared. A new conversation starts with the next question.";
		changed();
	};
	const submit = (q: string) => {
		if (busy) return;
		if (q.trim().toLowerCase() === CLEAR) return clear();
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
		clearTimeout(saying);
		status.textContent = "";
		log.replaceChildren();
	};

	// The opening: `$ whoami` typed, then what the core says first. Not
	// awaited, so the page can tear it down partway.
	void turnFor(null, "shell", 40);
	return stop;
}
