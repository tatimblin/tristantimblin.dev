// The /chat page (src/pages/chat.astro): a transcript styled as a terminal.
// Each question is a turn in a role="log" region (transcript.ts), answered
// from the core's events; the prompt line under it is a real form
// (input.ts); the suggestions sit in a bar below.
//
// Answers come from the /ask Worker when PUBLIC_ASK_URL is set. Without it,
// or when the Worker can't be reached, the same core runs in the page, which
// answers the suggested questions and says typed ones need the AI.

import { REGISTRY } from "../../worker/src/capabilities";
import { ask, opening } from "../../worker/src/core/ask";
import { decodeEvents, type Action, type AskEvent, type SuggestEvent } from "../../worker/src/core/events";
import { actionControl } from "./dom";
import { safeHref } from "./format";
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
/** How long the page waits for the Worker before giving up on an answer. */
const ASK_TIMEOUT_MS = 30_000;
/** How close to the bottom (px) still counts as following the answer. */
const FOLLOW_SLACK = 48;

export interface ChatElements {
	/** The scrolling column the log and the prompt line sit in. */
	scroller: HTMLElement;
	log: HTMLElement;
	form: HTMLFormElement;
	input: HTMLInputElement;
	suggestBar: HTMLElement;
}

/** Starts the chat in the page's elements. Returns a function that tears it
 *  down, for when the page is swapped away. */
export async function start({ scroller, log, form, input, suggestBar }: ChatElements): Promise<() => void> {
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
	scroller.addEventListener(
		"scroll",
		() => (follow = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < FOLLOW_SLACK),
		{ passive: true, signal },
	);
	const changed = () => {
		if (follow) scroller.scrollTop = scroller.scrollHeight;
	};

	const setSuggestions = (s: SuggestEvent) => {
		// The same set again: keep the buttons, and the focus on one.
		const key = JSON.stringify(s.items.map((i) => [i.label, i.action]));
		if (suggestBar.dataset.key === key) return;
		suggestBar.dataset.key = key;
		suggestBar.replaceChildren(...s.items.map((item) => actionControl(item.label, item.action, act, "chat-suggestion")));
	};

	const chat = transcript(log, {
		act: (a) => act(a),
		wait,
		suggest: setSuggestions,
		changed,
		stickers: REGISTRY.stickers,
	});

	const remote = async function* (path: string, q?: string): AsyncGenerator<AskEvent> {
		const url = `${ASK_URL}${path}${q === undefined ? "" : `?q=${encodeURIComponent(q)}`}`;
		const timeout = AbortSignal.timeout(ASK_TIMEOUT_MS);
		// AbortSignal.any is newer than the rest; without it, only the timeout.
		const both = "any" in AbortSignal ? AbortSignal.any([signal, timeout]) : timeout;
		const res = await fetch(url, { signal: both });
		if (!res.ok || !res.body) throw new Error(`ask ${res.status}`);
		yield* decodeEvents(res.body);
	};

	/** Draws one answer into `turn`, from the Worker if set, else from the
	 *  page's own core. If the Worker fails before drawing anything, the page
	 *  answers instead; if it fails partway, the answer is left as it is with
	 *  a note, so the visitor never sees two answers to one question. */
	const answer = async (turn: Turn, q: string | null) => {
		const local = () => (q === null ? opening() : ask(q, localLoad));
		if (ASK_URL) {
			try {
				for await (const e of remote(q === null ? "/opening" : "/ask", q ?? undefined)) {
					if (stopped) return;
					await turn.draw(e);
				}
				return;
			} catch {
				if (stopped) return;
				if (turn.drawn) return turn.note("(the answer broke off)");
				turn.reset();
				turn.note("(the /ask Worker didn't answer, so this page answered on its own)");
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

	const line = promptLine(form, input, (q) => void submit(q), signal);
	let busy = false;

	/** One turn: the question echoed, its answer drawn, the prompt back. */
	const turnFor = async (q: string | null, prompt: PromptKind, typeMs = 0) => {
		busy = true;
		line.busy(true);
		log.setAttribute("aria-busy", "true");
		follow = true;
		try {
			const turn = await chat.turn(q ?? "whoami", prompt, typeMs);
			await answer(turn, q);
		} finally {
			if (!stopped) {
				log.setAttribute("aria-busy", "false");
				line.busy(false);
				busy = false;
				changed();
				// Focus that fell to the page (a suggestion bar redrawn) goes
				// back to the prompt line, where a keyboard did nothing to pop.
				if (finePointer && (document.activeElement === document.body || !document.activeElement)) line.focus();
			}
		}
	};
	const submit = (q: string) => (busy ? undefined : turnFor(q, "you"));

	/** Types a question into the prompt line, as if the visitor had, and asks it. */
	const run = async (q: string) => {
		if (busy) return;
		busy = true;
		line.busy(true);
		try {
			await line.type(q, wait, 16);
		} finally {
			input.value = "";
		}
		if (!stopped) await turnFor(q, "you");
	};

	/** Does what a heading phrase, a suggestion or a widget button says: asks
	 *  its question, or opens its link. */
	function act(a: Action) {
		if (a.type === "ask") return void run(a.prompt);
		const href = safeHref(a.href);
		if (href) window.open(href, "_blank", "noopener,noreferrer");
	}

	const stop = () => {
		if (stopped) return;
		stopped = true;
		abort.abort();
		suggestBar.replaceChildren();
		delete suggestBar.dataset.key;
		log.replaceChildren();
	};

	// The opening: `$ whoami` typed, then what the core says first. Not
	// awaited, so the page can tear it down partway.
	void turnFor(null, "shell", 40);
	return stop;
}
