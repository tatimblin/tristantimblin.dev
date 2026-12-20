// A session IS a conversation: every one is a session from its first
// question, and whoever holds its link (`/?s=<id>`) is in it, live: a
// visitor's other tabs, a friend they sent it to, and an agent talking to
// the /ask Worker over A2A on the same id. The Worker keeps each one in a
// Durable Object (worker/src/session/): the conversation's signed state,
// a replay log of its turns (each question and the events its answer
// drew), one turn at a time, and the view (the page's theme), which
// `set_theme` and the theme card's edits (PUT /session/<id>/theme) change.
// A session forgets itself SESSION_TTL_MS after its last change (a turn,
// or the theme).
//
// This module is the contract: the view, the id, what GET /session/<id>
// answers, and the messages an open page hears on the session's live
// socket. DOM-free and Worker-safe.

import * as z from "zod/mini";
import { PromptStyle, Theme } from "./theme";

export { PROMPT_STYLES, PromptStyle } from "./theme";

/** What a session shows: everything a tool may change about the page,
 *  which is its theme (./theme.ts). None until one is set: a page then
 *  keeps its visitor's own look (a conversation doesn't paint everyone
 *  paper just by starting). `prompt`: a prompt style set while there's no
 *  theme, which no page paints; a palette set later takes it. */
export const View = z.strictObject({ theme: z.optional(Theme), prompt: z.optional(PromptStyle) });
export type View = z.infer<typeof View>;
export const DEFAULT_VIEW: View = {};

/** A change to the view: any of the theme's fields, merged over the
 *  session's (worker/src/session/core.ts). */
export type ViewPatch = { theme?: Partial<Theme> };

/** A session forgets itself this long after its last change. */
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const SESSION_TTL_HOURS = SESSION_TTL_MS / 3_600_000;

/** What a change kept by a session says of how long it lasts. */
export const SHARED_FOR = `on this link for ${SESSION_TTL_HOURS} hours`;

/** A session's id: 22 base64url characters (128 random bits), the whole of
 *  what lets someone into it. Never logged. */
export const SessionId = z.string().check(z.regex(/^[A-Za-z0-9_-]{22}$/));
export type SessionId = z.infer<typeof SessionId>;

/** `raw` if it is a session id, else null. */
export const parseSessionId = (raw: unknown): SessionId | null => (SessionId.safeParse(raw).success ? (raw as SessionId) : null);

/** The query parameter a session link carries. */
export const SESSION_PARAM = "s";

const TurnNumber = z.int().check(z.positive());

/** The page that asked a turn: a random tag of its own, sent with each
 *  question, so it can skip its own turns on the socket (it draws them
 *  from its answer). Short base64url; no person behind it. */
export const AskerTag = z.string().check(z.regex(/^[A-Za-z0-9_-]{8,32}$/));
export const parseAskerTag = (raw: unknown): string | null => (AskerTag.safeParse(raw).success ? (raw as string) : null);

/** One turn as the session keeps it for replay: its number (1 for the
 *  conversation's first), the question as asked, who asked it (`from`),
 *  and the events its answer
 *  drew, in the protocol's shape (./events.ts; each one checked again by
 *  whoever draws it, so they're `unknown` here). `done`: the answer has
 *  ended. `cut`: it ran past what a turn may keep, so its end isn't kept
 *  (or its Worker died). Only the newest turns are kept. */
export const SessionTurn = z.object({ n: TurnNumber, q: z.string(), events: z.array(z.unknown()), done: z.boolean(), cut: z.optional(z.boolean()), from: z.optional(AskerTag) });
export type SessionTurn = z.infer<typeof SessionTurn>;

/** What the live socket sends when it opens and after every change to the
 *  view: the view, and when the session expires (ms since the epoch). GET
 *  /session/<id> answers the same with the turns kept, oldest first, for
 *  a page opening the link to replay. */
export const SessionView = z.object({ type: z.literal("view"), view: View, expiresAt: z.int().check(z.positive()), turns: z.optional(z.array(SessionTurn)) });
export type SessionView = z.infer<typeof SessionView>;

/** A turn, live, as the socket sends it to every page on the link:
 *  `start` when it begins (its events so far: none, or all of them for a
 *  page catching up as its socket opens), then batches of `events` as the
 *  answer streams, and `end` once it's over. Each carries the turn's
 *  number and question. Batches of one turn arrive in order. */
export const TurnMessage = z.object({
	type: z.literal("turn"),
	n: TurnNumber,
	q: z.string(),
	events: z.array(z.unknown()),
	start: z.optional(z.boolean()),
	end: z.optional(z.boolean()),
	from: z.optional(AskerTag),
});
export type TurnMessage = z.infer<typeof TurnMessage>;

export const SessionMessage = z.discriminatedUnion("type", [SessionView, TurnMessage]);
export type SessionMessage = z.infer<typeof SessionMessage>;

/** A message from the live socket (or GET's answer), or null for one this
 *  page doesn't know. */
export function parseSessionMessage(raw: unknown): SessionMessage | null {
	const r = SessionMessage.safeParse(raw);
	return r.success ? r.data : null;
}

/** The socket's query parameter: the newest turn a page has drawn whole,
 *  so the socket's catch-up sends only the turns after it. */
export const AFTER_PARAM = "after";
