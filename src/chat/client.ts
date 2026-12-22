// The chat, the home page (src/pages/index.astro): a quiet terminal on paper. The
// prompt line is a real form (input.ts) under the intro, the suggestions
// sit under it (the opening's, built into the page, ChatElements.opening, so
// it asks nothing first), and each question is a turn in a role="log"
// region below them (transcript.ts), answered from the core's events.
//
// The look and the session it shares are look.ts: it sees each answer's
// events (a theme card changes the preset, a session event puts the link in
// the address) and hears the session's socket. The session is the
// conversation, and everyone on its link is in it: the turns this page
// didn't ask (another tab's, a friend's, an agent's) are drawn into the
// same log as they stream (shared.ts), and opening the link replays them.
// One turn at a time: a question asked while another page's answer runs
// waits in the "next" line ("someone is asking…") and goes once it ends.
//
// Every answer comes from the /ask Worker (ask.ts), in the page's session,
// which keeps the conversation; one that can't be reached says so
// (answer.ts).
// The column follows the answer down (follow.ts) and each finished answer is
// said once to a screen reader (announcer.ts). The newest now playing card
// stays live (live-track.ts), and what just happened is posted unasked when
// the visitor is quiet (moments.ts). This file wires them: the
// turns, the queue, the page's own commands (`clear`, and `p10k`, which
// switches the prompt line's look), and where the focus goes after an answer.

import { parseEvent, type Action, type SuggestEvent } from "@whois/chat-protocol/events";
import { announcer } from "./announcer";
import { drawAnswer, type Drawn } from "./answer";
import { askUrl, asker } from "./ask";
import { look, themeOnPage } from "./look";
import { ASKER, shared } from "./shared";
import { statusLine } from "./status";
import { ghost } from "./ghost";
import { actionControl, el, onAction } from "./dom";
import type { Early } from "./early";
import { followScroll } from "./follow";
import { promptLine } from "./input";
import { transcript } from "./transcript";
import { cardsIn, loadCards, prefetchCards, type Layer } from "./card-layer";
import type { LiveTracks } from "./live-track";
import { FIRST_MS, moments, type Moment } from "./moments";
import { liveMoments, type PushedMoment } from "./live-moments";
import type { TrackData } from "@whois/chat-protocol/cards/track";
import { agoText, MOMENTS } from "@whois/chat-protocol/moments";
import { noted } from "@whois/chat-protocol/parts/figure";
import type { Frame } from "@whois/chat-protocol/parts/frame";
import { trackCard } from "@whois/chat-protocol/parts/track";
import { SPOTIFY_SSE_URL } from "../lib/spotify";

/** The "next" line's mark while a question waits for another page's turn. */
export const WAITING = "someone is asking… then ›";

/** What typed at the prompt clears the screen and the conversation. */
export const CLEAR = "clear";
export const isClear = (q: string) => q.trim().toLowerCase() === CLEAR;

/** What typed at the prompt switches the prompt line to its other look:
 *  asked as "p10k rainbow" (or "p10k lean"), which the Worker answers free
 *  (worker/src/capabilities/prompt.ts), so the change joins the session. */
export const P10K = "p10k";
export const isP10k = (q: string) => q.trim().toLowerCase() === P10K;

/** The opening's suggestions, from the page's JSON (index.astro). */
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
	/** The opening's events, as JSON, built into the page. */
	opening: HTMLElement;
	/** The art over the intro: a click focuses the prompt line. */
	art?: HTMLElement | null;
	/** Where the login banner's date goes. */
	lastLogin?: HTMLElement | null;
	/** What the page's shell was asked before the client was in (early.ts):
	 *  asked once, as soon as the chat starts. */
	early?: Early | null;
}

/** Under automation (navigator.webdriver) the page opens no stream and posts
 *  nothing unasked, unless a test sets `window.__chatLiveFeed` (the stream's
 *  URL) or `window.__chatUnasked` (true) first; a visitor's page never
 *  reads them. */
const automated = () => typeof navigator !== "undefined" && navigator.webdriver;
const testHook = (name: "__chatLiveFeed" | "__chatUnasked") => (window as unknown as Record<string, unknown>)[name];
const feedUrl = () => {
	if (!automated()) return SPOTIFY_SSE_URL;
	const t = testHook("__chatLiveFeed");
	return typeof t === "string" ? t : null;
};
/** The tool line each pushed moment's card is drawn under, as if asked. */
const TOOL_LINES: Record<string, { name: string; args: Record<string, string> }> = {
	workout: { name: "lifting", args: { verb: "list", sort: "newest" } },
	release: { name: "code", args: { verb: "list", sort: "newest" } },
};

/** A pushed card's "just finished" line (its body part's), or a release's
 *  "released 2 hours ago" (its figure's note), as of now, not when it was
 *  sent. */
const asOfNow = (m: PushedMoment) => {
	const hold = (MOMENTS[m.kind] as { holdMs?: number }).holdMs ?? 0;
	const agoMs = hold - (m.until - performance.now());
	if (m.widget.kind !== "card") return m.widget;
	if (m.kind === "release") return noted(m.widget, `released ${agoText(agoMs)}`);
	const f = m.widget.data as Frame;
	const live = { endedMinutesAgo: Math.min(59, Math.max(0, Math.floor(agoMs / 60_000))) };
	return { ...m.widget, data: { ...f, parts: f.parts.map((p) => (p.type === "body" && p.live ? { ...p, live } : p)) } };
};

/** How long the page watches the stream for music, after it opens it. */
const WATCH_FOR = 30 * 60_000;
const postsUnasked = () => !automated() || testHook("__chatUnasked") === true;

/** The banner's last login: a day and a few hours ago, as a terminal
 *  prints it ("Sat, Dec 13, 06:00"), 24-hour, in en-US. */
export function lastLoginText(now: Date): string {
	const d = new Date(now.getTime() - 1.3 * 24 * 60 * 60 * 1000);
	return d.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** Starts the chat in the page's elements. Returns a function that tears it
 *  down, for when the page is swapped away. */
export async function start({ scroller, log, form, input, suggestBar, status, opening, art, lastLogin, early }: ChatElements): Promise<() => void> {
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
	const ask = asker(askUrl(), signal);
	const statusBar = statusLine(form);

	const setSuggestions = (s: SuggestEvent) => {
		// The same set again: keep the buttons, and the focus on one.
		const key = JSON.stringify(s.items.map((i) => [i.label, i.action]));
		if (suggestBar.dataset.key === key) return;
		// The page's own buttons, unbound (index.astro draws the opening's in
		// actionControl's markup): adopted, so nothing is redrawn under a
		// finger or the first paint.
		const shell = suggestBar.dataset.key === undefined ? ([...suggestBar.children] as HTMLElement[]) : [];
		suggestBar.dataset.key = key;
		if (shell.length === s.items.length && s.items.every((item, i) => shell[i]!.textContent === item.label))
			shell.forEach((b, i) => onAction(b, s.items[i]!.action, act));
		else suggestBar.replaceChildren(...s.items.map((item) => actionControl(item.label, item.action, act, "chat-suggestion")));
	};

	/** The live now playing track, made from the card layer when first wanted. */
	let live: LiveTracks | null = null;
	/** Until when moments watch the stream for music (watchEnd, once they
	 *  open; 0 before): a layer that comes late, by any route, still gets
	 *  the rest of the watch. */
	let holdUntil = 0;
	const liveIn = (cards: Layer) => {
		if (live) return live;
		live = cards.liveTracks({
			url: feedUrl(),
			signal,
			onVisibility: (fn, s) => document.addEventListener("visibilitychange", fn, { signal: s }),
			evicted: () => changed(),
			onSight: (el, fn) => {
				const io = new IntersectionObserver(([e]) => fn(!!e?.isIntersecting));
				io.observe(el);
				return () => io.disconnect();
			},
		});
		const left = holdUntil - performance.now();
		if (left > 0) live.hold(left);
		return live;
	};
	const chat = transcript(log, {
		act: (a, clicked) => act(a, clicked),
		wait,
		suggest: setSuggestions,
		changed,
		track: (slot, data, cards) => liveIn(cards).watch(slot, data),
	});
	// Everyone else's turns on the link, and the session itself.
	const others = shared(chat, { changed, said: (words) => !stopped && announce.say(words) });
	const looks = look(askUrl(), signal, (id) => statusBar.session(id), others);

	const line = promptLine(form, input, (q) => void submit(q), signal);
	let busy = false;
	/** When the visitor last typed, or an answer last ended. */
	let lastActive = performance.now();
	input.addEventListener("input", () => (lastActive = performance.now()), { signal });
	input.addEventListener("keydown", () => (lastActive = performance.now()), { signal });
	// The ghost completes the opening's questions and the ones on offer now.
	const openingLabels = (openingSuggestions(opening)?.items ?? []).map((i) => i.label);
	const offered = () => [...suggestBar.querySelectorAll("button")].map((b) => b.textContent ?? "");
	const ghostLine = ghost(input, form.querySelector<HTMLElement>(".chat-ghost") ?? el("span"), () => [...offered(), ...openingLabels, P10K], () => !busy, signal);

	/** From a question's first moment (a suggestion's typing included) to
	 *  its answer's end: suggestions are ignored and the log is busy. */
	const begin = () => {
		busy = true;
		// The suggestions go out of sight while it runs (chat.css), and a
		// focused one would drop the focus to the page: it goes where it
		// would at the end (refocus), the prompt line on a mouse, else the
		// log, without popping a keyboard.
		if (suggestBar.contains(document.activeElement)) {
			if (finePointer) line.focus();
			else {
				log.tabIndex = -1;
				log.focus({ preventScroll: true });
			}
		}
		log.setAttribute("aria-busy", "true");
		ghostLine.refresh();
	};

	/** Focus that fell to the page (a suggestion bar redrawn) or was parked
	 *  on the log (begin), or that a
	 *  mouse click left on a button, goes back to the prompt line, where a
	 *  keyboard did nothing to pop. On a touch screen that would pop the
	 *  keyboard: focus that fell goes to the first new suggestion after a key
	 *  pressed one, else to the bar itself. */
	const refocus = (clicked?: HTMLElement) => {
		const at = document.activeElement;
		const fell = !at || at === document.body || at === log;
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
	 *  can be typed (a keyboard's activation keeps its focus where it was).
	 *  Another page's turn running (known, or the Worker says busy): the
	 *  question waits for it instead. */
	const turnFor = async (q: string, clicked?: HTMLElement) => {
		begin();
		line.state("running");
		scroll.resume();
		if (others.running()) return waitFor(q, clicked);
		let drawn: Drawn = "failed";
		try {
			const turn = chat.turn(q);
			const asked = performance.now();
			try {
				drawn = await drawAnswer(turn, ask(q, looks.session(), ASKER), isStopped, looks.see);
			} finally {
				if (drawn === "busy") turn.remove();
				else {
					const words = turn.end();
					if (!stopped) {
						announce.say(words);
						statusBar.ended(drawn === "ok", performance.now() - asked);
					}
				}
			}
		} finally {
			if (!stopped) {
				if (drawn === "busy") void waitFor(q, clicked, waited);
				else after(clicked);
				waited = drawn === "busy";
			}
		}
	};
	/** The last answer was busy: the next wait is the longer one. */
	let waited = false;
	/** Someone else on the link is asking: `q` waits in the "next" line
	 *  (where it can still be changed or cancelled) until their turn ends,
	 *  then goes as a queued question does. */
	const waitFor = async (q: string, clicked?: HTMLElement, again = false) => {
		line.queue(q, WAITING);
		announce.now("Someone else on this link is asking. Yours goes next.");
		await others.idle(signal, again);
		if (!stopped) after(clicked);
	};
	/** A turn is over: the question queued meanwhile runs, if any, or the
	 *  prompt comes back. */
	const after = (clicked?: HTMLElement) => {
		const queued = line.takeQueued();
		const clears = queued !== null && isClear(queued);
		const next = clears ? null : queued;
		if (clears) clear();
		if (next !== null) void turnFor(next);
		else {
			log.setAttribute("aria-busy", "false");
			line.state("idle");
			busy = false;
			lastActive = performance.now();
			changed();
			refocus(clicked);
			ghostLine.refresh();
		}
	};
	/** `clear`: the screen and the conversation, as a terminal's clear does:
	 *  the page leaves the session (its link still holds it), and the next
	 *  question starts a new one. The look stays: it's the visitor's saved
	 *  theme ("reset the theme" is what goes back to paper). */
	const clear = () => {
		looks.leave();
		waited = false;
		log.replaceChildren();
		live?.drop();
		announce.now("Cleared. A new conversation starts with the next question.");
		changed();
	};
	const submit = (q: string) => {
		if (busy) return;
		if (isClear(q)) return clear();
		if (isP10k(q)) return turnFor(`${P10K} ${themeOnPage().prompt === "lean" ? "rainbow" : "lean"}`);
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
		delete form.dataset.ready;
		suggestBar.replaceChildren();
		delete suggestBar.dataset.key;
		announce.now("");
		log.replaceChildren();
	};

	// Moments, unasked: a turn of its own with the tool's line and card, when
	// something just happened and the visitor is quiet. The track playing,
	// while the stream is watched (WATCH_FOR) or its card is live, unless the
	// visitor asked for one first; and what the Worker pushes (a workout).
	const watchEnd = performance.now() + FIRST_MS + WATCH_FOR;
	const asked = () => !!log.querySelector('.chat-turn:not(.chat-unasked) [data-part="track"]');
	const pushed = liveMoments({ url: askUrl() ? `${askUrl().replace(/^http/, "ws")}/live` : null, signal });
	/** The music watch's stream, once the layer is in (if the import at
	 *  open failed, by whatever loads it later). The layer's download counts
	 *  inside moments' settle window (SETTLE_MS): on a slow link the music
	 *  may miss it and rank against what posted meanwhile, which beats
	 *  loading the layer ahead of the client being ready. */
	const music = () => {
		const cards = holdUntil ? cardsIn() : null;
		return cards ? liveIn(cards) : live;
	};
	const playing = () => {
		const l = music();
		const d = l?.latest();
		const watched = performance.now() < watchEnd || !!l?.current;
		return d?.playing && watched && !asked() ? [{ kind: "track" as const, key: "track", at: 0, d }] : [];
	};
	if (postsUnasked())
		void moments<Moment & ({ d: TrackData } | PushedMoment)>({
			open: () => {
				if (feedUrl()) {
					holdUntil = watchEnd;
					void loadCards().then(liveIn, () => {});
				}
				pushed.open();
			},
			alive: () => [...playing(), ...pushed.alive()],
			settled: () => (!feedUrl() || !!(music()?.latest() || live?.failed())) && pushed.settled(),
			quiet: () => !busy && input.value === "",
			lastActive: () => lastActive,
			hidden: () => document.hidden,
			signal,
			post: (m) => {
				if (stopped) return;
				const turn = chat.turn();
				if ("d" in m) {
					void turn.draw({ type: "tool", id: "now-c", name: "now_playing", args: {}, state: "done" });
					void turn.draw({ type: "widget", id: "now-w", tool: "now-c", status: "ready", ...trackCard(m.d) });
				} else {
					void turn.draw({ type: "tool", id: m.widget.tool!, ...(TOOL_LINES[m.kind] ?? { name: m.kind, args: {} }), state: "done" });
					void turn.draw(asOfNow(m));
				}
				announce.say(turn.end());
				changed();
			},
		}).catch(() => {});

	// The opening: its suggestions in the bar (the page's, adopted); the
	// intro is the page's.
	const first = openingSuggestions(opening);
	if (first) setSuggestions(first);
	if (lastLogin) lastLogin.textContent = lastLoginText(new Date());
	art?.addEventListener("click", () => line.focus(), { signal });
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
	form.dataset.ready = "";
	// The cards, once the browser is idle: in before a first answer's card.
	prefetchCards();
	// What was asked before the client was in, once, now its listeners are on.
	early?.();
	return stop;
}
