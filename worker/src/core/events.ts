// The one shape every answer takes, whoever draws it: protocol v2.
//
// The /ask Worker turns a question into a stream of these events, one JSON
// object per line (NDJSON). The website's transcript (src/chat/client.ts)
// draws them; a later SSH server draws the same stream as ANSI, and an MCP
// server can expose the same tools. So nothing here knows about pixels, rows
// or colours. The schemas below are the protocol: every type is inferred from
// them, the Worker checks each event against them before sending it, and a
// client parses each line with them and drops what doesn't fit.
//
// THE RULES
// - `start` comes first in every stream, and `done` last.
// - Every event but `done`, `limit` and `error` has an `id`, short and
//   counted per stream (`t1`, `c1`, `w1`: see `ids()`), so the same answer
//   always has the same ids. They mean nothing across streams.
// - A repeated id updates what that id drew, never draws it twice: `text`
//   appends its delta, `tool` updates the tool line (running → done), and
//   `widget`, `heading`, `suggest`, `doodle` and `compose` replace it; a
//   `widget-patch` patches the widget with its id. An id
//   belongs to the type that used it first. (`core/blocks.ts` is these rules
//   as code, for any surface.)
// - Forward compatible: a client skips a line that isn't JSON, has a `type`
//   it doesn't know, or doesn't fit its schema, and draws the rest. A widget
//   whose `kind@v` it can't draw shows its `text`.
// - Actions (heading links, suggestions, widget buttons) are one union:
//   `ask` a prompt, `open` an https link, or `read` a post at a line.

import { z } from "zod";
import { widgetKind } from "../widgets";
import { cleanEvent } from "./sanitize";
import { SignedState } from "./transcript";
import { HttpsUrl } from "./url";

export { HttpsUrl, isHttpsUrl } from "./url";

// ACTIONS -------------------------------------------------------------------

/** Ask the core a question, as if typed: its answer prints below. */
export const AskAction = z.object({ type: z.literal("ask"), prompt: z.string().min(1).max(200) });
/** Open a link in a new tab. Only absolute https links. */
export const OpenAction = z.object({ type: z.literal("open"), href: HttpsUrl });
/** Read a post at a line: the page moves to the post (`/txt/<slug>/`) as a
 *  sheet over the chat, at the section (`anchor`), the quoted `text`
 *  highlighted; Back returns to the chat as it was. A surface without the
 *  page opens `url`. */
export const ReadAction = z.object({
	type: z.literal("read"),
	slug: z.string().regex(/^[a-z0-9-]+$/),
	url: HttpsUrl,
	anchor: z
		.string()
		.regex(/^[\p{L}\p{N}_-]+$/u)
		.optional(),
	text: z.string().min(1).max(1000),
	/** The post's title, for the page while it moves there. */
	title: z.string().min(1).max(200).optional(),
});
export const Action = z.discriminatedUnion("type", [AskAction, OpenAction, ReadAction]);
export type Action = z.infer<typeof Action>;
export type ReadAction = z.infer<typeof ReadAction>;

/** An id: short, from `ids()` or a registry (`bike.lifetime`). */
const Id = z.string().min(1).max(64);

/** A labelled action: a suggestion's button, or a widget's. */
export const Button = z.object({ label: z.string().min(1), action: Action });
export type Button = z.infer<typeof Button>;

// EVENTS --------------------------------------------------------------------

/** The first event of every stream. `v` is the protocol version; `id` names
 *  this answer (a message, in later multi-turn terms). */
export const StartEvent = z.object({ type: z.literal("start"), v: z.literal(2), id: Id });

/** Words in Tristan's voice. A repeated id appends `delta` to the same
 *  paragraph (sentences streaming in); a new id starts a new paragraph.
 *  `by` says who wrote them: "model" (Claude's words, checked, but its own:
 *  the page marks them with a faint ≈) or "template" (the tools' fixed
 *  sentences, word for word from the data). Absent: fixed copy. The first
 *  event of an id says it for the paragraph. */
export const TextEvent = z.object({ type: z.literal("text"), id: Id, delta: z.string(), by: z.enum(["model", "template"]).optional() });

export const ToolArgs = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string()).max(8)]));

/** A tool the answer used, shown as a dim line so visitors see what ran. It
 *  comes `running` when the tool starts; the same id comes again `done` or
 *  `error` when it ends. `label` is optional human copy ("checking Spotify"). */
export const ToolEvent = z.object({
	type: z.literal("tool"),
	id: Id,
	name: z.string().min(1).max(64),
	args: ToolArgs,
	state: z.enum(["running", "done", "error"]),
	label: z.string().optional(),
});

/** A widget: data drawn as a kind of box. `kind` and `v` pick the renderer
 *  and the schema `data` must fit (src/widgets/). `text` is REQUIRED: it's
 *  the plain-text fallback for SSH without the kind, screen readers, a kind
 *  the client doesn't know, and what a model sees. `tool` is the id of the
 *  tool event that made it. A repeated id replaces it (loading → ready). */
export const WidgetEvent = z.object({
	type: z.literal("widget"),
	id: Id,
	tool: Id.optional(),
	kind: z.string().regex(/^[a-z][a-z0-9-]*$/),
	v: z.int().positive(),
	status: z.enum(["loading", "ready", "error"]),
	data: z.unknown().optional(),
	text: z.string(),
	actions: z.array(Button).optional(),
});

/** One RFC 6902 JSON Patch operation. */
export const PatchOp = z.discriminatedUnion("op", [
	z.object({ op: z.literal("add"), path: z.string(), value: z.unknown() }),
	z.object({ op: z.literal("remove"), path: z.string() }),
	z.object({ op: z.literal("replace"), path: z.string(), value: z.unknown() }),
	z.object({ op: z.literal("move"), path: z.string(), from: z.string() }),
	z.object({ op: z.literal("copy"), path: z.string(), from: z.string() }),
	z.object({ op: z.literal("test"), path: z.string(), value: z.unknown() }),
]);

/** A live change to a widget already drawn (now playing's progress), by its
 *  id: its data patched (core/patch.ts), checked against its kind, its text
 *  rewritten (core/blocks.ts). Nothing emits it yet; a patch for no widget,
 *  or one that doesn't apply, is skipped. */
export const WidgetPatchEvent = z.object({ type: z.literal("widget-patch"), id: Id, patch: z.array(PatchOp) });

/** One run of a heading: plain words, or a phrase that does something. */
export const HeadingRun = z.object({ text: z.string(), action: Action.optional() });
export type HeadingRun = z.infer<typeof HeadingRun>;

/** Large text that breaks out of the terminal, full width, in the heading
 *  face, like a widget does. Runs with an action are drawn with a dotted
 *  underline. A surface without large type (SSH) prints it as text. */
export const HeadingEvent = z.object({ type: z.literal("heading"), id: Id, runs: z.array(HeadingRun).min(1) });

/** One of Tristan's drawings, by name, slapped on the widget whose id is
 *  `target`, like a sticker. Only when the drawing fits what it's about. */
export const DoodleEvent = z.object({ type: z.literal("doodle"), id: Id, target: Id, sticker: z.string().regex(/^[a-z][a-z0-9-]*$/) });

/** Questions (or links) to offer next. `id` per item is stable (a registry
 *  id like `bike.lifetime`); a repeated event id replaces the set. */
export const SuggestEvent = z.object({
	type: z.literal("suggest"),
	id: Id,
	items: z.array(Button.extend({ id: Id })),
});

/** Widgets already drawn, arranged together, by their ids. Reserved for
 *  Phase 4's `compose` tool: nothing emits it yet, and clients skip it. */
export const ComposeEvent = z.object({
	type: z.literal("compose"),
	id: Id,
	arrangement: z.enum(["row", "stack", "compare"]),
	widgets: z.array(Id).min(1),
	caption: z.string().optional(),
});

/** A refusal for being over a limit: the visitor's rate, the day's budget,
 *  or the conversation's length. The page shows its text plainly. */
export const LimitEvent = z.object({ type: z.literal("limit"), reason: z.enum(["rate", "budget", "turns"]), text: z.string() });

/** Something went wrong; the text is safe to show. `id`, when given, is what
 *  it's about (a widget, a tool). */
export const ErrorEvent = z.object({ type: z.literal("error"), id: Id.optional(), text: z.string() });

/** The conversation so far, signed by the Worker (core/transcript.ts): the
 *  last event before `done` of an answer that continues a conversation. The
 *  page keeps the newest and sends it back with the next question; it never
 *  reads inside it. A client that doesn't know it skips it (and stays
 *  single-turn). */
export const StateEvent = z.object({ type: z.literal("state"), id: Id, state: SignedState });

/** A dim aside about the answer, not in Tristan's voice: "(starting a new
 *  conversation)". */
export const NoteEvent = z.object({ type: z.literal("note"), id: Id, text: z.string().min(1).max(200) });

/** The end of one answer. */
export const DoneEvent = z.object({ type: z.literal("done") });

export const AskEvent = z.discriminatedUnion("type", [
	StartEvent,
	TextEvent,
	ToolEvent,
	WidgetEvent,
	WidgetPatchEvent,
	HeadingEvent,
	DoodleEvent,
	SuggestEvent,
	ComposeEvent,
	LimitEvent,
	ErrorEvent,
	StateEvent,
	NoteEvent,
	DoneEvent,
]);
export type AskEvent = z.infer<typeof AskEvent>;
export type StartEvent = z.infer<typeof StartEvent>;
export type TextEvent = z.infer<typeof TextEvent>;
export type ToolEvent = z.infer<typeof ToolEvent>;
export type WidgetEvent = z.infer<typeof WidgetEvent>;
export type WidgetPatchEvent = z.infer<typeof WidgetPatchEvent>;
export type HeadingEvent = z.infer<typeof HeadingEvent>;
export type DoodleEvent = z.infer<typeof DoodleEvent>;
export type SuggestEvent = z.infer<typeof SuggestEvent>;
export type ComposeEvent = z.infer<typeof ComposeEvent>;
export type LimitEvent = z.infer<typeof LimitEvent>;
export type ErrorEvent = z.infer<typeof ErrorEvent>;
export type DoneEvent = z.infer<typeof DoneEvent>;
export type StateEvent = z.infer<typeof StateEvent>;
export type NoteEvent = z.infer<typeof NoteEvent>;
export type EventType = AskEvent["type"];

export const PROTOCOL = 2;

// WIDGET KINDS --------------------------------------------------------------
// Each kind (`box@1`, `stat@1`, `list@1`, `quote@1`) is a module in src/widgets/, with
// its data schema, its plain text and its ANSI renderer; `widgetKind` finds
// one by kind and v.

// HELPERS -------------------------------------------------------------------

/** A heading as plain text, for surfaces without large type. */
export const headingText = (h: Pick<HeadingEvent, "runs">) => h.runs.map((r) => r.text).join("");

/** Ids for one stream: `next("w")` → "w1", then "w2"; each prefix counts on
 *  its own, so ids don't shift when another kind of event is added. The
 *  prefixes in use: m (start), t (text), c (tool call), w (widget), h
 *  (heading), d (doodle), s (suggest), k (compose), x (state), n (note). */
export function ids() {
	const counts = new Map<string, number>();
	return (prefix: string) => {
		const n = (counts.get(prefix) ?? 0) + 1;
		counts.set(prefix, n);
		return `${prefix}${n}`;
	};
}

/** The server's check: the event cleaned (core/sanitize.ts: no escapes,
 *  controls or bidi tricks in any string, so every surface gets clean
 *  events) and then as its schema reads it, or a throw. A bad event is the
 *  core's bug, never the visitor's, so tests fail loudly. A widget's `data`
 *  must fit its kind's schema, and a ready widget of a kind this core
 *  doesn't know is a bug too. */
export function checkEvent(e: AskEvent): AskEvent {
	const out = AskEvent.parse(cleanEvent(e));
	if (out.type === "widget") {
		const kind = widgetKind(out.kind, out.v);
		if (!kind) throw new Error(`unknown widget kind ${out.kind}@${out.v}`);
		if (out.data !== undefined) out.data = kind.schema.parse(out.data);
		else if (out.status === "ready") throw new Error(`widget ${out.id} is ready with no data`);
	}
	return out;
}

/** A client's check: the event, cleaned as the server cleans it (what came
 *  over the network is untrusted), or null when it isn't one this client
 *  knows (an unknown type, a bad shape). Never throws. */
export function parseEvent(raw: unknown): AskEvent | null {
	const r = AskEvent.safeParse(cleanEvent(raw));
	return r.success ? r.data : null;
}

/** A widget's data as its kind reads it, or null when the kind is unknown or
 *  the data doesn't fit (the client then shows `text`). */
export function widgetData<T = unknown>(w: WidgetEvent): T | null {
	const kind = widgetKind(w.kind, w.v);
	if (!kind) return null;
	const r = kind.schema.safeParse(w.data);
	return r.success ? (r.data as T) : null;
}

/** One event as one NDJSON line, checked first (`checkEvent` throws on a
 *  bad one). */
export const encodeEvent = (e: AskEvent) => JSON.stringify(checkEvent(e)) + "\n";

/** Reads an NDJSON stream back into events, in order, as lines arrive. Lines
 *  that aren't JSON, or aren't an event this client knows, are skipped. */
export async function* decodeEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<AskEvent> {
	const reader = body.getReader();
	const dec = new TextDecoder();
	let buf = "";
	const read = (line: string): AskEvent | null => {
		if (!line) return null;
		try {
			return parseEvent(JSON.parse(line));
		} catch {
			return null;
		}
	};
	for (;;) {
		const { done, value } = await reader.read();
		if (value) buf += dec.decode(value, { stream: true });
		let nl: number;
		while ((nl = buf.indexOf("\n")) >= 0) {
			const e = read(buf.slice(0, nl).trim());
			buf = buf.slice(nl + 1);
			if (e) yield e;
		}
		if (done) break;
	}
	const e = read((buf + dec.decode()).trim());
	if (e) yield e;
}
