// What one answer has drawn so far, by id: protocol v2's update-in-place
// rules (events.ts) as a pure reducer, so every surface (the web page, SSH,
// tests) reads a repeated id the same way. A surface makes one per stream,
// since ids are counted per stream, feeds it each event, and draws the
// change it returns.

import type { AskEvent, TextEvent } from "./events";

/** A text paragraph as it stands, its deltas joined. */
export type TextBlock = TextEvent & { text: string };

/** What an event does to the screen:
 *  - `add`: a new block (a first id, or an event with no id of its own:
 *    limit, done, and error, whose id names what it is about).
 *  - `append`: more words for the paragraph `block`; `delta` is what's new.
 *  - `replace`: a new version of a block already drawn (a tool line's state,
 *    a widget going loading → ready, a new suggestion set); `prev` is the old.
 *  - `skip`: nothing to draw (an id reused by another type, a patch, `start`). */
export type Change =
	| { op: "add"; event: AskEvent }
	| { op: "append"; block: TextBlock; delta: string }
	| { op: "replace"; event: AskEvent; prev: AskEvent }
	| { op: "skip"; event: AskEvent };

export function blocks() {
	const byId = new Map<string, AskEvent>();
	const texts = new Map<string, TextBlock>();
	return {
		/** The block an id names now, if any. */
		get: (id: string) => byId.get(id),
		/** A paragraph's text so far. */
		text: (id: string) => texts.get(id)?.text,
		apply(e: AskEvent): Change {
			// Reserved, or nothing to draw on its own.
			if (e.type === "start" || e.type === "widget-patch") return { op: "skip", event: e };
			// An error's id names what it's about, not the error: always new.
			if (e.type === "error" || !("id" in e)) return { op: "add", event: e };
			const prev = byId.get(e.id);
			if (!prev) {
				byId.set(e.id, e);
				if (e.type === "text") texts.set(e.id, { ...e, text: e.delta });
				return { op: "add", event: e };
			}
			// An id belongs to the type that used it first.
			if (prev.type !== e.type) return { op: "skip", event: e };
			if (e.type === "text") {
				const block = texts.get(e.id)!;
				block.text += e.delta;
				block.delta = e.delta;
				return { op: "append", block, delta: e.delta };
			}
			byId.set(e.id, e);
			return { op: "replace", event: e, prev };
		},
	};
}

export type Blocks = ReturnType<typeof blocks>;
