// The /chat transcript: a list of turns in a role="log" region, each the
// question as it was asked and an answer drawn from the core's events.
//
// An answer's children are keyed by event id, and every event goes through
// the core's blocks() reducer (@whois/chat-protocol/blocks), so a repeated id
// updates what it drew instead of drawing again: a text delta is appended to
// its paragraph, a tool line goes running → done on the same node, a widget
// is swapped for its new version in the same place, a removed one comes
// off. That's
// what streaming answers rely on.
//
// Everything printed is text (textContent or text nodes), never HTML, and
// cleaned again here (@whois/chat-protocol/sanitize) whatever its source.
//
// The log isn't live (streamed text would be read a word at a time, or not
// at all): when a turn ends, end() gives what a screen reader should hear of
// its answer, for the page's status region to say once. Each echo and answer
// carries a visually hidden speaker ("You asked:", "Tristan:").

import { blocks } from "@whois/chat-protocol/blocks";
import type { AskEvent, SuggestEvent } from "@whois/chat-protocol/events";
import { cleanEvent } from "@whois/chat-protocol/sanitize";
import { el, hiddenText, spokenText, type Act } from "./dom";
import { sentences, toolLine, typingChunks } from "./format";
import { renderHeading } from "./heading";
import { cardsFailed, cardsIn, DRAWN_KINDS, loadCards, whenCards, type Layer } from "./card-layer";
import { cardHeight } from "./card-size";
import type { WidgetEvent } from "@whois/chat-protocol/events";
import type { Frame } from "@whois/chat-protocol/parts/frame";
import type { TrackPart } from "@whois/chat-protocol/parts/track";
import type { LiveTrack } from "./live-track";

export interface TranscriptOptions {
	/** What a heading phrase does. */
	act: Act;
	/** A pause between typed words; resolves at once under reduced motion. */
	wait: (ms: number) => Promise<void>;
	/** The answer offered questions to ask next. */
	suggest: (s: SuggestEvent) => void;
	/** The drawing grew (to keep the view at the bottom). */
	changed: () => void;
	/** A now playing part was drawn, with the layer that drew it (live-track.ts keeps the newest live). */
	track?: (slot: HTMLElement, data: LiveTrack, cards: Layer) => void;
}

/** A ready card's track part, with the card's title when the card is the
 *  track's alone; else null. */
function trackOf(e: WidgetEvent, widgetData: <T>(w: WidgetEvent) => T | null): LiveTrack | null {
	const f = e.status === "ready" && e.kind === "card" && e.v === 1 ? widgetData<Frame>(e) : null;
	const p = f?.parts.find((p): p is TrackPart => p.type === "track");
	if (!p) return null;
	return f!.parts.length === 1 ? { ...p, title: f!.title } : p;
}

/** The prompt an echo shows: the live prompt's ❯ alone, as
 *  Powerlevel10k's transient prompt leaves a line it has run (index.astro
 *  draws the live one). */
function promptElement(): HTMLElement {
	const p = el("span", "chat-prompt");
	p.setAttribute("aria-hidden", "true");
	p.textContent = "❯";
	return p;
}

export interface Turn {
	/** The answer's container. */
	readonly answer: HTMLElement;
	/** Whether the answer has put anything on screen yet. */
	readonly drawn: boolean;
	/** Draws one event (awaits its typing; `instant`: none, for a turn
	 *  replayed from the session, shared.ts). */
	draw(e: AskEvent, o?: { instant?: boolean }): Promise<void>;
	/** A dim note under the answer: "(the answer broke off)". */
	note(text: string): void;
	/** Clears the answer and its ids, to draw a different one instead. */
	reset(): void;
	/** Takes the whole turn off the log: a question the session was too
	 *  busy to ask (client.ts asks it again later). */
	remove(): void;
	/** The turn is over: its activity cues go, and this returns its answer
	 *  as a screen reader should hear it (tool lines left out, a widget as
	 *  its text). */
	end(): string;
}

export function transcript(log: HTMLElement, opts: TranscriptOptions) {
	const { act, wait, changed } = opts;

	/** Types `text` onto the end of `p`, a word at a time, as one text node
	 *  (all at once when `instant`). */
	const type = async (p: HTMLElement, text: string, instant = false) => {
		const node = document.createTextNode("");
		p.append(node);
		if (instant) {
			node.appendData(text);
			return changed();
		}
		for (const chunk of typingChunks(text)) {
			node.appendData(chunk);
			changed();
			if (chunk.trim()) await wait(12);
		}
	};

	/** Starts a turn: the question echoed after its prompt, then an empty
	 *  answer. With no question, a turn nobody asked for (the now playing
	 *  card the page posts by itself, moments.ts): no echo. `relayed`: a
	 *  turn this page didn't ask (shared.ts: someone else on the link, or a
	 *  replay), whose asker isn't known, so it's "Asked:", not "You asked:". */
	function turn(question?: string, relayed = false): Turn {
		const section = el("section", question === undefined ? "chat-turn chat-unasked" : "chat-turn");
		const answer = el("div", "chat-answer");
		if (question === undefined) section.append(hiddenText("Tristan, unasked:", "p"), answer);
		else {
			const echo = el("p", "chat-echo");
			const q = el("span", "chat-question");
			echo.append(hiddenText(relayed ? "Asked: " : "You asked: "), promptElement(), " ", q);
			section.append(echo, hiddenText("Tristan:", "p"), answer);
			q.textContent = question;
		}
		log.append(section);
		changed();
		// Asked: until end(), the answer shows it's still coming.
		section.classList.add("is-running");

		let view = blocks();
		// What each id drew.
		let nodes = new Map<string, HTMLElement>();
		let drawn = false;
		// A widget's words, for the status region: its event's own text.
		const said = new WeakMap<HTMLElement, string>();

		const add = (id: string | undefined, node: HTMLElement) => {
			if (id) {
				node.dataset.id = id;
				nodes.set(id, node);
			}
			answer.append(node);
			changed();
		};
		/** A widget as DOM: its card, or (no layer: it couldn't load) its text. */
		const card = (e: WidgetEvent, cards: Layer | null) => {
			const node = cards ? cards.renderWidget(e, act) : el("p", e.status === "error" ? "chat-text chat-dim" : "chat-text", e.text);
			if (e.status === "ready") said.set(node, e.text);
			return node;
		};
		/** A drawn now playing part is kept live (live-track.ts). */
		const watch = (e: WidgetEvent, node: HTMLElement, cards: Layer | null) => {
			if (!cards || !opts.track || !node.classList.contains("chat-slot")) return;
			const track = trackOf(e, cards.widgetData);
			if (track) opts.track(node, track, cards);
		};
		const swap = (id: string, node: HTMLElement) => {
			const old = nodes.get(id);
			node.dataset.id = id;
			nodes.set(id, node);
			if (old) old.replaceWith(node);
			else answer.append(node);
			changed();
			return old;
		};

		async function draw(event: AskEvent, { instant = false }: { instant?: boolean } = {}) {
			const change = view.apply(cleanEvent(event));
			if (change.op === "skip") return;
			// A default card the model's show replaced.
			if (change.op === "remove") return nodes.get((change.prev as WidgetEvent).id)?.remove();
			if (change.op === "append") {
				const p = nodes.get(change.block.id);
				if (!p) return;
				drawn = true;
				return type(p, change.delta, instant);
			}
			const e = change.event;
			const again = change.op === "replace";
			switch (e.type) {
				case "text": {
					const p = el("p", "chat-text");
					// Claude's own words wear a faint ≈ (ChatLayout): checked, but
					// not word for word from the data, as a template's are.
					if (e.by) p.dataset.by = e.by;
					add(e.id, p);
					drawn = true;
					return type(p, e.delta, instant);
				}
				case "tool": {
					drawn = true;
					const line = toolLine(e);
					const old = again ? nodes.get(e.id) : undefined;
					const p = old ?? el("p", "chat-tool");
					if (p.textContent !== line) p.textContent = line;
					p.dataset.state = e.state;
					if (!old) add(e.id, p);
					return;
				}
				case "widget": {
					drawn = true;
					const cards = cardsIn();
					const drawable = e.status === "ready" && DRAWN_KINDS.has(`${e.kind}@${e.v}`);
					/** Draws the card where `was` stands, unless that was
					 *  replaced, removed or reset meanwhile: the newer one
					 *  stands. (Not isConnected: the chat may be off the page,
					 *  kept behind the tray, page.ts.) */
					const fill = (was: HTMLElement, cards: Layer | null) => {
						if (nodes.get(e.id) !== was || was.parentNode !== answer) return;
						const node = card(e, cards);
						swap(e.id, node);
						watch(e, node, cards);
						// Its text for now: the card when the layer comes in.
						if (!cards) whenCards((c) => fill(node, c));
					};
					if (cards || cardsFailed() || !drawable) {
						const node = card(e, cards);
						if (again) swap(e.id, node);
						else add(e.id, node);
						// Failed: this one's text, until another try brings the layer.
						if (!cards && drawable) {
							whenCards((c) => fill(node, c));
							void loadCards().catch(() => {});
						}
						return watch(e, node, cards);
					}
					// The card layer isn't in yet: a block of about the card's
					// height holds its place, and the card takes it when the layer
					// comes (in order: each waits in its own place). Nothing else
					// in the answer waits for it.
					const hold = el("div", "chat-slot chat-slot--held");
					hold.setAttribute("aria-busy", "true");
					hold.style.blockSize = `${cardHeight(e, answer.clientWidth)}px`;
					said.set(hold, e.text);
					if (again) swap(e.id, hold);
					else add(e.id, hold);
					void loadCards().then((c) => fill(hold, c), () => fill(hold, null));
					return;
				}
				case "heading": {
					drawn = true;
					const h = renderHeading(e, act);
					if (again) swap(e.id, h);
					else add(e.id, h);
					return;
				}
				case "suggest":
					return opts.suggest(e);
				case "limit":
					drawn = true;
					return add(undefined, el("p", "chat-text", e.text));
				case "error":
					drawn = true;
					return add(undefined, el("p", "chat-text chat-dim", e.text));
				case "note":
					// An aside about the answer ("starting a new conversation").
					return add(e.id, el("p", "chat-text chat-dim chat-note", e.text));
				default:
					// start, done, state (the session keeps it), session (look.ts
					// joins it), busy (client.ts waits), and any type added later.
					return;
			}
		}

		return {
			answer,
			get drawn() {
				return drawn;
			},
			draw,
			note(text: string) {
				answer.append(el("p", "chat-text chat-dim chat-note", text));
				changed();
			},
			reset() {
				view = blocks();
				nodes = new Map();
				drawn = false;
				answer.replaceChildren();
			},
			remove() {
				section.remove();
				changed();
			},
			end() {
				section.classList.remove("is-running");
				const words: string[] = [];
				for (const n of answer.children) {
					if (!(n instanceof HTMLElement) || n.hidden || n.classList.contains("chat-tool")) continue;
					const w = said.get(n) ?? spokenText(n);
					if (w) words.push(w);
				}
				return sentences(words);
			},
		};
	}

	return { turn };
}

export type Transcript = ReturnType<typeof transcript>;
