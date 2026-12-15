// The /chat page (src/pages/chat.astro): a quiet terminal on paper. The
// prompt line is a real form (input.ts) under the intro, the suggestions
// sit under it (the opening's, built into the page, ChatElements.opening, so
// it asks nothing first), and each question is a turn in a role="log"
// region below them (transcript.ts), answered from the core's events.
//
// The look and the session it shares are look.ts: it sees each answer's
// events (a theme card changes the preset, a session event puts the link in
// the address) and hears the session's socket.
//
// Every answer comes from the /ask Worker (ask.ts), with the conversation's
// state (conversation.ts); one that can't be reached says so (answer.ts).
// The column follows the answer down (follow.ts) and each finished answer is
// said once to a screen reader (announcer.ts). This file wires them: the
// turns, the queue, the page's own commands (`clear`, `cat ~/.p10k.zsh`, the
// `p10k configure` wizard, p10k.ts), and where the focus goes after an answer.

import { parseEvent, type Action, type SuggestEvent } from "@whois/chat-protocol/events";
import { announcer } from "./announcer";
import { drawAnswer } from "./answer";
import { askUrl, asker } from "./ask";
import { conversation } from "./conversation";
import { look, promptOnPage } from "./look";
import { wizard } from "./p10k";
import { CONFIGURE, configureCommand, isConfigure } from "@whois/chat-protocol/p10k";
import { P10K_PATH, prompt } from "@whois/chat-protocol/cards/prompt";
import { NUDGE, placeholderAt, voice } from "./voice";
import { statusLine } from "./status";
import { ghost } from "./ghost";
import { NOT_YET, WORDS } from "@whois/chat-protocol/voice";
import { DEFAULT_PRESET, nextPreset, Preset, PRESET_EMOJI, THEME_KEY } from "@whois/chat-protocol/session";
import { actionControl, el } from "./dom";
import { followScroll } from "./follow";
import { promptLine } from "./input";
import { transcript } from "./transcript";

/** What typed at the prompt clears the screen and the conversation. */
export const CLEAR = "clear";
export const isClear = (q: string) => q.trim().toLowerCase() === CLEAR;

/** What typed at the prompt reads the prompt line's config back. */
export const CAT = `cat ${P10K_PATH}`;
export const isCat = (q: string) => q.trim().replace(/\s+/g, " ") === CAT;

/** The opening's suggestions, from the page's JSON (chat.astro). */
function openingSuggestions(opening: HTMLElement): SuggestEvent | null {
	try {
		const e = parseEvent(JSON.parse(opening.textContent ?? ""));
		return e?.type === "suggest" ? e : null;
	} catch {
		return null;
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
	/** The art over the intro: a click focuses the prompt line. */
	art?: HTMLElement | null;
	/** Where the login banner's date goes. */
	lastLogin?: HTMLElement | null;
	/** The emoji keys in the prompt line: they ask until the input opens (voice.ts). */
	emojiRow?: HTMLElement | null;
	/** Where a letter key is nudged toward the keys, while there is no input. */
	nudge?: HTMLElement | null;
}

/** The banner's last login: a day and a few hours ago, as a terminal
 *  prints it ("Sat, Dec 13, 06:00"), 24-hour, in en-US. */
export function lastLoginText(now: Date): string {
	const d = new Date(now.getTime() - 1.3 * 24 * 60 * 60 * 1000);
	return d.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** Starts the chat in the page's elements. Returns a function that tears it
 *  down, for when the page is swapped away. */
export async function start({ scroller, log, form, input, suggestBar, status, opening, art, lastLogin, emojiRow, nudge }: ChatElements): Promise<() => void> {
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
	const statusBar = statusLine(form);
	const looks = look(askUrl(), signal, (id) => statusBar.session(id));
	const voices = voice();
	/** Puts the page in the visitor's stage: which controls show (chat.css)
	 *  and what the input's placeholder says. */
	const settleStage = () => {
		const stage = voices.stage();
		document.documentElement.dataset.chatStage = stage;
		input.placeholder = placeholderAt(stage, navigator.platform);
	};
	settleStage();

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
	// The ghost completes the opening's questions and the ones on offer now,
	// once typing is open.
	const openingLabels = (openingSuggestions(opening)?.items ?? []).map((i) => i.label);
	const offered = () => [...suggestBar.querySelectorAll("button")].map((b) => b.textContent ?? "");
	const ghostLine = ghost(input, form.querySelector<HTMLElement>(".chat-ghost") ?? el("span"), () => [...offered(), ...openingLabels, CAT, CONFIGURE], () => !busy && voices.stage() === "type", signal);

	/** From a question's first moment (a suggestion's typing included) to
	 *  its answer's end: suggestions are ignored and the log is busy. */
	const begin = () => {
		busy = true;
		log.setAttribute("aria-busy", "true");
		ghostLine.refresh();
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

	/** One turn: the question echoed, its answer drawn from the Worker, then
	 *  the question queued meanwhile, if any, or the prompt back. `clicked`
	 *  is the control a pointer pressed to ask it: on a mouse, the prompt
	 *  line takes the focus back from it at the end, so the next question
	 *  can be typed (a keyboard's activation keeps its focus where it was). */
	const turnFor = async (q: string, clicked?: HTMLElement) => {
		begin();
		line.state("running");
		scroll.resume();
		try {
			const turn = chat.turn(q);
			// Before typing is open, the step it was asked at (no tool lines
			// below 2: chat.css), and an emoji question counts.
			const step = voices.step();
			if (step < WORDS) turn.answer.closest<HTMLElement>(".chat-turn")!.dataset.step = String(step);
			voices.sent(q);
			const asked = performance.now();
			let ok = false;
			try {
				ok = await drawAnswer(turn, ask(q, talk.get(), looks.session(), step), talk, isStopped, looks.see);
			} finally {
				const words = turn.end();
				if (!stopped) {
					announce.say(words);
					statusBar.ended(ok, performance.now() - asked);
				}
			}
		} finally {
			if (!stopped) after(clicked);
		}
	};
	/** A turn is over: the question queued meanwhile runs, if any, or the
	 *  prompt comes back. */
	const after = (clicked?: HTMLElement) => {
		settleStage();
		const queued = line.takeQueued();
		const clears = queued !== null && isClear(queued);
		const next = clears ? null : queued;
		if (clears) clear();
		if (next !== null) void turnFor(next);
		else {
			log.setAttribute("aria-busy", "false");
			line.state("idle");
			busy = false;
			changed();
			refocus(clicked);
			ghostLine.refresh();
		}
	};
	/** `clear`: the screen and the conversation, as a terminal's clear does,
	 *  and the session: the look goes back to paper. */
	const clear = () => {
		talk.set(null);
		looks.leave();
		log.replaceChildren();
		announce.now("Cleared. A new conversation starts with the next question.");
		changed();
	};
	/** Words before typing is open: echoed, and answered here with a
	 *  puzzled face. Never sent, never counted. */
	const notYet = (q: string) => {
		const turn = chat.turn(q);
		void turn.draw({ type: "text", id: "t1", delta: NOT_YET }).then(() => announce.say(turn.end()));
	};
	/** `cat ~/.p10k.zsh`: the prompt line's config, as the page shows it,
	 *  drawn here as configure_prompt's card. Never sent. */
	const cat = (q: string) => {
		const turn = chat.turn(q);
		const w = prompt.make({ ...promptOnPage(), shared: false });
		void turn.draw({ type: "widget", id: "w1", status: "ready", ...w }).then(() => announce.say(turn.end()));
	};
	/** A bare `p10k configure`: the wizard asks here (p10k.ts), then its
	 *  answers go to the Worker as one command; q asks nothing. */
	const configure = async (q: string) => {
		begin();
		line.state("running");
		scroll.resume();
		const turn = chat.turn(q);
		const answers = await wizard(turn.answer, signal, changed);
		if (stopped) return;
		announce.say(turn.end());
		if (answers) void turnFor(configureCommand(answers));
		else after();
	};
	const submit = (q: string) => {
		if (busy) return;
		if (isClear(q)) return clear();
		if (!voices.allows(q)) return notYet(q);
		if (isCat(q)) return cat(q);
		if (isConfigure(q)) return configure(q);
		return turnFor(q);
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
		if (!stopped) await turnFor(q, clicked);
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

	// The opening: its suggestions in the bar; the intro is the page's.
	const first = openingSuggestions(opening);
	if (first) setSuggestions(first);
	if (lastLogin) lastLogin.textContent = lastLoginText(new Date());
	art?.addEventListener("click", () => (voices.stage() === "tap" ? emojiRow?.querySelector<HTMLElement>("button")?.focus() : line.focus()), { signal });

	// The emoji keys: one asks its emoji (🎨 with the next preset's).
	emojiRow?.addEventListener(
		"click",
		(e) => {
			const key = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-emoji]");
			if (!key || busy) return;
			if (nudge) nudge.textContent = "";
			const emoji = key.dataset.emoji!;
			const preset = Preset.safeParse(document.documentElement.dataset.preset);
			void turnFor(emoji === THEME_KEY ? emoji + PRESET_EMOJI[nextPreset(preset.success ? preset.data : DEFAULT_PRESET)] : emoji, key);
		},
		{ signal },
	);
	// Ctrl+L clears the screen, as in a shell.
	document.addEventListener(
		"keydown",
		(e) => {
			if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.key.toLowerCase() !== "l" || busy) return;
			e.preventDefault();
			clear();
		},
		{ signal },
	);
	// While there is no input, a letter key points at the keys.
	let nudged: ReturnType<typeof setTimeout> | undefined;
	document.addEventListener(
		"keydown",
		(e) => {
			if (!nudge || voices.stage() !== "tap" || e.ctrlKey || e.metaKey || e.altKey || !/^\p{L}$/u.test(e.key)) return;
			nudge.textContent = NUDGE;
			clearTimeout(nudged);
			nudged = setTimeout(() => (nudge.textContent = ""), 2_500);
		},
		{ signal },
	);
	signal.addEventListener("abort", () => clearTimeout(nudged), { once: true });
	return stop;
}
