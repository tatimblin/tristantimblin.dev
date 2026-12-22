// The one shape every answer takes, whoever draws it: protocol v2.
//
// The /ask Worker turns a question into a stream of these events, one JSON
// object per line (NDJSON). The website's transcript (src/chat/client.ts)
// draws them, and an MCP server can expose the same tools. So nothing here
// knows about pixels, rows or colours. The schemas below are the protocol:
// every type is inferred from them, the Worker checks each event against them before sending it, and a
// client parses each line with them and drops what doesn't fit.
//
// THE RULES
// - `start` comes first in every stream, and `done` last.
// - Every event but `done`, `limit`, `busy` and `error` has an `id`, short and
//   counted per stream (`t1`, `c1`, `w1`: see `ids()`), so the same answer
//   always has the same ids. They mean nothing across streams.
// - A repeated id updates what that id drew, never draws it twice: `text`
//   appends its delta, `tool` updates the tool line (running → done), and
//   `widget`, `heading` and `suggest` replace it. An id belongs to
//   the type that used it first. (`blocks.ts` is these rules
//   as code, for any surface.)
// - `remove` takes what an id drew off the screen (a default card the
//   model's `show` replaced). A client that doesn't know it skips it and
//   keeps that card too: beside a combined card it repeats a block, never
//   wrong, but twice.
// - Forward compatible: a client skips a line that isn't JSON, has a `type`
//   it doesn't know, or doesn't fit its schema, and draws the rest. A widget
//   whose `kind@v` it can't draw shows its `text`.
// - Actions (heading links, suggestions) are one: `ask` a prompt.

import * as z from "zod/mini";
import { cardKind } from "./cards";
import { cleanEvent } from "./sanitize";
import { SessionId } from "./session";
import { SignedState } from "./transcript";

// ACTIONS -------------------------------------------------------------------

/** The longest question, in characters: the page's input stops there and
 *  the Worker refuses a longer one. */
export const MAX_QUESTION = 200;

/** Ask the core a question, as if typed: its answer prints below. A union
 *  of one, so a new kind of action is a new member, not a new shape. */
const AskAction = z.object({ type: z.literal("ask"), prompt: z.string().check(z.minLength(1), z.maxLength(200)) });
export const Action = z.discriminatedUnion("type", [AskAction]);
export type Action = z.infer<typeof Action>;

/** An id: short, from `ids()` or a registry (`rides.lifetime`). */
const Id = z.string().check(z.minLength(1), z.maxLength(64));

/** A labelled action: a suggestion's button. */
export const Button = z.object({ label: z.string().check(z.minLength(1)), action: Action });
export type Button = z.infer<typeof Button>;

// EVENTS --------------------------------------------------------------------

/** The first event of every stream. `v` is the protocol version; `id` names
 *  this answer (a message, in later multi-turn terms). */
const StartEvent = z.object({ type: z.literal("start"), v: z.literal(2), id: Id });

/** Words in Tristan's voice. A repeated id appends `delta` to the same
 *  paragraph (sentences streaming in); a new id starts a new paragraph.
 *  `by` says who wrote them: "model" (Claude's words, checked, but its own:
 *  the page marks them with a faint ≈) or "template" (the tools' fixed
 *  sentences, word for word from the data). Absent: fixed copy. The first
 *  event of an id says it for the paragraph. */
export const TextEvent = z.object({ type: z.literal("text"), id: Id, delta: z.string(), by: z.optional(z.enum(["model", "template"])) });

const ToolArgs = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string()).check(z.maxLength(8))]));

/** A tool the answer used, shown as a dim line so visitors see what ran. It
 *  comes `running` when the tool starts; the same id comes again `done` or
 *  `error` when it ends. */
export const ToolEvent = z.object({
	type: z.literal("tool"),
	id: Id,
	name: z.string().check(z.minLength(1), z.maxLength(64)),
	args: ToolArgs,
	state: z.enum(["running", "done", "error"]),
});

/** A widget: data drawn as a kind of box. `kind` and `v` pick the renderer
 *  and the schema `data` must fit (cards/). `text` is REQUIRED: it's
 *  the plain-text fallback for SSH without the kind, screen readers, a kind
 *  the client doesn't know, and what a model sees. `tool` is the id of the
 *  tool event that made it. A repeated id replaces it. */
export const WidgetEvent = z.object({
	type: z.literal("widget"),
	id: Id,
	tool: z.optional(Id),
	kind: z.string().check(z.regex(/^[a-z][a-z0-9-]*$/)),
	v: z.int().check(z.positive()),
	status: z.enum(["ready", "error"]),
	data: z.optional(z.unknown()),
	text: z.string(),
});

/** One run of a heading: plain words, or a phrase that does something. */
export const HeadingRun = z.object({ text: z.string(), action: z.optional(Action) });
export type HeadingRun = z.infer<typeof HeadingRun>;

/** Large text that breaks out of the terminal, full width, in the heading
 *  face, like a widget does. Runs with an action are drawn with a dotted
 *  underline. A surface without large type (SSH) prints it as text. */
export const HeadingEvent = z.object({ type: z.literal("heading"), id: Id, runs: z.array(HeadingRun).check(z.minLength(1)) });

/** Questions (or links) to offer next. `id` per item is stable (a registry
 *  id like `rides.lifetime`); a repeated event id replaces the set. */
export const SuggestEvent = z.object({
	type: z.literal("suggest"),
	id: Id,
	items: z.array(z.extend(Button, { id: Id })),
});

/** A refusal for being over a limit: the visitor's rate, the day's budget,
 *  or the conversation's length. The page shows its text plainly. */
const LimitEvent = z.object({ type: z.literal("limit"), reason: z.enum(["rate", "budget", "turns"]), text: z.string() });

/** Something went wrong; the text is safe to show. `id`, when given, is what
 *  it's about (a widget, a tool). */
export const ErrorEvent = z.object({ type: z.literal("error"), id: z.optional(Id), text: z.string() });

/** The conversation so far, signed by the Worker (worker/src/core/transcript.ts): the
 *  last event before `done` of an answer that continues a conversation.
 *  Internal now: the session keeps it (worker/src/session/), and the
 *  Worker takes it out of the stream before it reaches a page or an
 *  agent. */
const StateEvent = z.object({ type: z.literal("state"), id: Id, state: SignedState });

/** The session this answer runs in (session.ts): every question is asked
 *  in one, a new one at a conversation's first. Sent right after `start`,
 *  so the page puts its id in the address (`?s=`) at once and listens to
 *  it: everyone on the link sees the turn as it streams. `turn` is this
 *  answer's number in the conversation: the asking page draws its own
 *  answer from this stream and skips the socket's copy of it. A client
 *  that doesn't know it skips it. */
const SessionEvent = z.object({ type: z.literal("session"), id: Id, session: SessionId, expiresAt: z.int().check(z.positive()), turn: z.optional(z.int().check(z.positive())) });

/** Someone else on the link is asking: the session runs one turn at a
 *  time, so this question wasn't asked. The page waits for that turn to
 *  end (the socket says so) and asks it again. `text` is for a surface
 *  that can't wait (an agent over A2A). */
const BusyEvent = z.object({ type: z.literal("busy"), text: z.string() });

/** A dim aside about the answer, not in Tristan's voice: "(starting a new
 *  conversation)". */
const NoteEvent = z.object({ type: z.literal("note"), id: Id, text: z.string().check(z.minLength(1), z.maxLength(200)) });

/** What `id` drew comes off the screen (a default card that the model's
 *  `show` replaced: worker/src/core/offers.ts). */
const RemoveEvent = z.object({ type: z.literal("remove"), id: Id });

/** The end of one answer. */
const DoneEvent = z.object({ type: z.literal("done") });

export const AskEvent = z.discriminatedUnion("type", [
	StartEvent,
	TextEvent,
	ToolEvent,
	WidgetEvent,
	HeadingEvent,
	SuggestEvent,
	LimitEvent,
	ErrorEvent,
	StateEvent,
	SessionEvent,
	BusyEvent,
	NoteEvent,
	RemoveEvent,
	DoneEvent,
]);
export type AskEvent = z.infer<typeof AskEvent>;
type StartEvent = z.infer<typeof StartEvent>;
export type TextEvent = z.infer<typeof TextEvent>;
export type ToolEvent = z.infer<typeof ToolEvent>;
export type WidgetEvent = z.infer<typeof WidgetEvent>;
export type HeadingEvent = z.infer<typeof HeadingEvent>;
export type SuggestEvent = z.infer<typeof SuggestEvent>;
type LimitEvent = z.infer<typeof LimitEvent>;
export type ErrorEvent = z.infer<typeof ErrorEvent>;
type DoneEvent = z.infer<typeof DoneEvent>;
type StateEvent = z.infer<typeof StateEvent>;
type NoteEvent = z.infer<typeof NoteEvent>;
export type SessionEvent = z.infer<typeof SessionEvent>;

// WIDGET KINDS --------------------------------------------------------------
// Each kind (`stat@1`, `list@1`, `entries@1`, ...) is a module in
// cards/, with its data schema and its plain text; `cardKind` finds
// one by kind and v.

// HELPERS -------------------------------------------------------------------

/** A heading as plain text, for surfaces without large type. */
export const headingText = (h: Pick<HeadingEvent, "runs">) => h.runs.map((r) => r.text).join("");

/** Ids for one stream: `next("w")` → "w1", then "w2"; each prefix counts on
 *  its own, so ids don't shift when another kind of event is added. The
 *  prefixes in use: m (start), t (text), c (tool call), w (widget), h
 *  (heading), s (suggest), x (state), k (session), n (note). */
export function ids() {
	const counts = new Map<string, number>();
	return (prefix: string) => {
		const n = (counts.get(prefix) ?? 0) + 1;
		counts.set(prefix, n);
		return `${prefix}${n}`;
	};
}

/** The server's check: the event cleaned (sanitize.ts: no escapes,
 *  controls or bidi tricks in any string, so every surface gets clean
 *  events) and then as its schema reads it, or a throw. A bad event is the
 *  core's bug, never the visitor's, so tests fail loudly. A widget's `data`
 *  must fit its kind's schema, and a ready widget of a kind this core
 *  doesn't know is a bug too. */
export function checkEvent(e: AskEvent): AskEvent {
	const out = AskEvent.parse(cleanEvent(e));
	if (out.type === "widget") {
		const kind = cardKind(out.kind, out.v);
		if (!kind) throw new Error(`unknown widget kind ${out.kind}@${out.v}`);
		if (out.data !== undefined) out.data = kind.schema.parse(out.data);
		else if (out.status === "ready") throw new Error(`widget ${out.id} is ready with no data`);
	}
	return out;
}

/** The events a client reads: all but `state`, which the Worker keeps for
 *  the session and never sends on, so a client bundles no transcript
 *  schema. */
const ClientEvent = z.discriminatedUnion("type", [StartEvent, TextEvent, ToolEvent, WidgetEvent, HeadingEvent, SuggestEvent, LimitEvent, ErrorEvent, SessionEvent, BusyEvent, NoteEvent, RemoveEvent, DoneEvent]);

/** A client's check: the event, cleaned as the server cleans it (what came
 *  over the network is untrusted), or null when it isn't one this client
 *  knows (an unknown type, a bad shape, a `state`). Never throws. */
export function parseEvent(raw: unknown): AskEvent | null {
	const r = ClientEvent.safeParse(cleanEvent(raw));
	return r.success ? r.data : null;
}

/** A widget's data as `kinds` reads it, or null when its kind isn't there
 *  or the data doesn't fit (the client then shows `text`). A card@1 with a
 *  part that doesn't fit is read without it (its kind's `read`). A client
 *  passes the kinds it draws (the page's: card@1, theme@2, topics@1), so it
 *  bundles no other. */
export function readWith<T = unknown>(kinds: ReadonlyMap<string, { schema: z.ZodMiniType; read?: (data: unknown) => unknown }>, w: WidgetEvent): T | null {
	const kind = kinds.get(`${w.kind}@${w.v}`);
	if (!kind) return null;
	const r = kind.schema.safeParse(w.data);
	return r.success ? (r.data as T) : ((kind.read?.(w.data) as T | undefined) ?? null);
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
