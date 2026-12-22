// The blocks a turn offers the model, and its `show` (CHAT_SHOW on;
// card-vision.md "show"). Each tool result marks one default card, drawn
// the moment the tool returns as it is today, and may offer up to two
// others built from the same result (the capability's `offers`). The model
// reads them as `blocks` in the result, `{id, type, label, default?}`, and
// may call `show(ids)` once to override the defaults: another block, a
// combination across tools, or no card ([]). It ends the turn after the
// words; before any, the loop asks for them next (ai/converse.ts).
//
// - Ids are the source and the block's key in call order ("rides.total",
//   "music.top_songs"), with ".2" on a repeat, issued here per turn and
//   never on the wire. Show refuses an id this turn didn't issue: a stale
//   one, a made-up one, one from an earlier turn (offers are stripped from
//   what history keeps: runTools keeps `remembered`).
// - Caps (`fits`), on the defaults as they draw (a fan-out's later ones
//   aren't drawn, duplicates never are) and on what show picks.
// - An override replaces the first default's card in place with the
//   composed one, and removes the other defaults (the protocol's `remove`).
//   Only card@1 is offered: theme@2 and topics@1 are never shown or taken
//   off.

import { z } from "zod";
import { card } from "@whois/chat-protocol/cards/card";
import type { Widget } from "@whois/chat-protocol/cards";
import type { AskEvent } from "@whois/chat-protocol/events";
import type { Frame } from "@whois/chat-protocol/parts/frame";

/** The most ids show takes, and the most blocks a card holds from one
 *  source, or from several. */
export const MAX_SHOWN = 3;
const MAX_ONE_SOURCE = 2;
/** A frame's most parts (parts/frame.ts). */
const MAX_PARTS = 4;

/** show's input: strict and required-only. Strict tool use drops
 *  maxItems, so up to eight parse (what a transcript round keeps) and the
 *  caps take the first that fit. */
export const ShowInput = z
	.object({ ids: z.array(z.string().max(64)).max(8).describe("Block ids from this turn's tool results, in drawing order, best first; [] for no card.") })
	.strict();

/** A block as the model reads it, in a tool result's `blocks`. */
interface Listed {
	id: string;
	type: string;
	label: string;
	default?: true;
}

/** A block offered this turn. */
interface Block {
	id: string;
	source: string;
	label: string;
	widget: Widget;
	/** The tool line it came from. */
	line: string;
	/** The widget event that draws it, while it's on screen. */
	drawn?: string;
}

/** What a call offers: its default card(s) and the others. */
export interface Offered {
	source: string;
	/** The defaults' keys: one, or one a card. */
	key: string | string[];
	label?: string;
	defaults: Widget[];
	others: { key: string; label: string; widget: Widget }[];
	line: string;
}

const frameOf = (w: Widget) => w.data as Frame;
const partsOf = (w: Widget) => frameOf(w).parts.length;
const typeOf = (w: Widget) => frameOf(w).parts.map((p) => p.type).join("+");
const isCard = (w: Widget) => w.kind === "card" && w.v === 1;
/** A card's title less the source's name: "now playing" of "spotify · now
 *  playing", a default's label when its capability gives none. */
const what = (title: string) => title.split(" · ").slice(1).join(" · ") || title;

/** Whether blocks fit one card: two from one source, three from several,
 *  four parts in all. A default set (wrapped's figure and lists) is one
 *  block. */
const fits = (bs: Pick<Block, "source" | "widget">[]) =>
	bs.length <= (new Set(bs.map((b) => b.source)).size > 1 ? MAX_SHOWN : MAX_ONE_SOURCE) && bs.reduce((n, b) => n + partsOf(b.widget), 0) <= MAX_PARTS;

/** The card for blocks shown together: one block's own card; several in
 *  one frame, each part under its source and label (the page's subheads),
 *  titled by their sources' names ("bay wheels + gym"), no numbers. */
function compose(bs: Pick<Block, "source" | "label" | "widget">[]): Widget {
	if (bs.length === 1) return bs[0]!.widget;
	const frames = bs.map((b) => frameOf(b.widget));
	const names = new Set(frames.map((f) => f.name));
	const parts = bs.flatMap((b) => frameOf(b.widget).parts.map((p) => ({ part: { ...p, source: p.source ?? b.source }, label: b.label })));
	// Mixed as the page and the text read it: by the parts' sources.
	const mixed = new Set(parts.map((x) => x.part.source)).size > 1;
	const lines = frames.flatMap((f) => [f.caption ?? []].flat());
	return card.make({
		...(names.size === 1 && frames[0]!.name ? { name: frames[0]!.name } : {}),
		title: [...new Set(frames.map((f) => f.title.split(" · ")[0]!))].join(" + "),
		parts: parts.map((x) => (mixed ? { ...x.part, label: x.part.label ?? x.label } : x.part)),
		...(lines.length ? { caption: lines } : {}),
	});
}

/** A turn's offers: `take` each call's as it returns (what to draw, and
 *  the `blocks` its result lists), `show` once at the end. */
export function offerBook() {
	const blocks: Block[] = [];
	const seen = new Map<string, number>();
	const issue = (base: string) => {
		const n = (seen.get(base) ?? 0) + 1;
		seen.set(base, n);
		return n === 1 ? base : `${base}.${n}`;
	};
	const onScreen = () => blocks.filter((b) => b.drawn);
	/** What show put on screen, once it has. */
	let shown: Block[] | null = null;

	return {
		/** Every block's text: what a reply this turn may state (grounding). */
		texts: () => blocks.map((b) => b.widget.text),
		get size() {
			return blocks.length;
		},
		/** The ids on screen, in order: the defaults drawn, or what show put
		 *  there. For the evals' best-block grade (aptitude/grade.ts) only. */
		screen: () => (shown ?? onScreen()).map((b) => b.id),
		/** A call's offers, as it returns: the defaults to draw (each with the
		 *  widget event id `wid` makes), in order, less those past the caps or
		 *  already on screen; and what its result lists. A default that isn't
		 *  a card@1 (a theme) draws as always and isn't listed. */
		take(o: Offered, wid: () => string): { draw: { id: string; widget: Widget }[]; listed: Listed[] } {
			const draw: { id: string; widget: Widget }[] = [];
			const listed: Listed[] = [];
			for (const [i, w] of o.defaults.entries()) {
				if (!isCard(w)) {
					draw.push({ id: wid(), widget: w });
					continue;
				}
				const key = typeof o.key === "string" ? o.key : (o.key[i] ?? o.key[0] ?? "card");
				const label = typeof o.key === "string" && o.label ? o.label : what(frameOf(w).title);
				const b: Block = { id: issue(`${o.source}.${key}`), source: o.source, label, widget: w, line: o.line };
				const on = onScreen();
				const twice = on.some((x) => x.widget.text === w.text);
				if (!twice && (!on.length || fits([...on, b]))) {
					b.drawn = wid();
					draw.push({ id: b.drawn, widget: w });
				}
				blocks.push(b);
				listed.push({ id: b.id, type: typeOf(w), label: b.label, ...(b.drawn ? { default: true as const } : {}) });
			}
			for (const x of o.others) {
				if (!isCard(x.widget)) continue;
				const b: Block = { id: issue(`${o.source}.${x.key}`), source: o.source, label: x.label, widget: x.widget, line: o.line };
				blocks.push(b);
				listed.push({ id: b.id, type: typeOf(x.widget), label: b.label });
			}
			return { draw, listed };
		},
		/** The model's show: the events that put its card on screen (the
		 *  other defaults removed, then the first default's card replaced; a
		 *  new card when none drew), and what the transcript keeps of it. An id
		 *  this turn didn't offer, or a repeat, keeps the defaults; past the
		 *  caps, the first that fit; an input that doesn't parse, the
		 *  defaults. `ok`: it was shown. `wid` makes a new widget id. */
		show(input: unknown, wid: () => string): { events: AskEvent[]; said: string; ok: boolean; ids?: string[] } {
			const p = ShowInput.safeParse(input);
			if (!p.success) return { events: [], said: "Not shown: that call didn't fit show's input, so the default card stays.", ok: false };
			const { ids } = p.data;
			const no = (said: string) => ({ events: [], said, ok: false, ids });
			const picked = ids.map((id) => blocks.find((b) => b.id === id));
			if (!blocks.length) return no("Nothing to show: no tool offered a card this turn.");
			if (picked.some((b) => !b) || new Set(ids).size !== ids.length) return no(`Not shown: ${ids.filter((id) => !blocks.some((b) => b.id === id)).join(", ") || "an id twice"} wasn't offered this turn, so the default card stays.`);
			const chosen: Block[] = [];
			for (const b of picked as Block[]) if (fits([...chosen, b])) chosen.push(b);
			const on = onScreen();
			const said = chosen.length ? `Shown: ${chosen.map((b) => `${b.id} (${typeOf(b.widget)}, ${b.label})`).join("; ")}` : "Shown: no card";
			shown = chosen;
			if (chosen.length === on.length && chosen.every((b, i) => b === on[i])) return { events: [], said, ok: true, ids };
			// The other defaults come off first, then the first is replaced: a
			// screen between the two events (they may arrive a frame apart)
			// shows one default, never the new card beside an old one.
			const into = chosen.length ? (on[0]?.drawn ?? wid()) : undefined;
			const events: AskEvent[] = on.filter((b) => b.drawn !== into).map((b) => ({ type: "remove", id: b.drawn! }));
			if (chosen.length) {
				const w = compose(chosen);
				events.push({ type: "widget", id: into!, tool: chosen[0]!.line, kind: w.kind, v: w.v, status: "ready", data: w.data, text: w.text });
			}
			for (const b of on) b.drawn = undefined;
			if (chosen.length) chosen[0]!.drawn = into;
			return { events, said, ok: true, ids };
		},
	};
}

export type OfferBook = ReturnType<typeof offerBook>;
