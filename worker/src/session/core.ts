// A session's rules, apart from its Durable Object (do.ts) so tests run
// them without the runtime: what it keeps, when it expires, one turn at a
// time, and what each change tells the open pages. The contract (the view,
// the turns, the socket's messages, the TTL) is
// @whois/chat-protocol/session, the theme it holds
// @whois/chat-protocol/theme.
//
// A session is a conversation, for pages and agents alike: its signed
// state (core/transcript.ts, which the Worker reads at a turn's start and
// writes at its end) and a replay log of its turns. A turn is begun (a
// lock with a deadline: a second asker is told the session is busy),
// relayed as its answer streams (each batch kept and sent to every open
// page), and finished (the state kept, the lock let go). A turn's log is
// kept compact (a paragraph's deltas joined, a tool line or card replaced
// in place, as the page's own reducer draws them) and bounded in bytes, so
// it fits a Durable Object's value; only the newest KEPT_TURNS are kept.

import { DEFAULT_VIEW, SESSION_TTL_MS, View, type SessionMessage, type SessionTurn, type SessionView, type TurnMessage, type ViewPatch } from "@whois/chat-protocol/session";
import { DEFAULT_THEME } from "@whois/chat-protocol/theme";
import type { AskEvent } from "@whois/chat-protocol/events";
import { b64url } from "../core/transcript";

/** Turns one conversation may have before typed questions stop reaching
 *  the model (suggestions still answer), across everyone on its link.
 *  `clear` starts anew. */
export const MAX_CONVERSATION_TURNS = 30;
/** Turns the replay log keeps: the newest. */
export const KEPT_TURNS = MAX_CONVERSATION_TURNS;
/** The most of one turn's events kept for replay, as JSON: well under a
 *  Durable Object value's 128 KiB. Past it the turn is `cut`: the rest
 *  still streams live, but isn't kept. */
export const MAX_TURN_BYTES = 64_000;
/** How long a turn holds the session: past this its Worker is taken to
 *  have died, and the next question may begin. */
export const LOCK_MS = 90_000;
/** Open pages (sockets) one session takes. */
export const MAX_SOCKETS = 20;

/** What a session keeps under its one key. `state`: the conversation's
 *  signed state as its last turn left it. `last`: the newest turn's
 *  number. `lock`: the turn in flight, and when it lapses. `agent` is the
 *  state as an older Worker kept it (an A2A agent's), read as `state`. */
export interface SessionRecord {
	view: View;
	expiresAt: number;
	state?: unknown;
	last?: number;
	lock?: { n: number; until: number };
	/** When it (re)started: the pages' sign that turn numbers began again. */
	born?: number;
	agent?: unknown;
}

/** One turn as kept (one key each): what replays it. `bytes` is its
 *  events' JSON length. */
export interface StoredTurn extends SessionTurn {
	bytes: number;
}

/** A new session's record. */
export const fresh = (now: number): SessionRecord => ({ view: { ...DEFAULT_VIEW }, expiresAt: now + SESSION_TTL_MS, born: now });

/** The record, or null once it has expired (or never was). A record
 *  whose view no longer parses (one an older Worker kept, from before
 *  themes were palettes) is dropped, not migrated: gone, like an expired one. */
export const alive = (r: SessionRecord | undefined | null, now: number): SessionRecord | null => (r && r.expiresAt > now && View.safeParse(r.view).success ? r : null);

/** A change to the view: the theme's fields merged over what's there (the
 *  default's, if the session has none yet, or a fresh record), checked by
 *  the view's schema, and the expiry pushed back to a full TTL from now.
 *  The prompt alone on a session with no theme is kept beside it, not as
 *  a theme. Throws
 *  for a patch the schema refuses. */
export function changed(r: SessionRecord | null, patch: ViewPatch, now: number): SessionRecord {
	const base = r ?? fresh(now);
	// The prompt alone, on a session with no theme: nothing to merge it
	// into but paper, which would paint over every visitor's own palette.
	// Kept as the view's `prompt` (no page paints it), for a palette set
	// later; the asker's page alone takes it now (theme.ts).
	const promptOnly = !!patch.theme && Object.keys(patch.theme).every((k) => k === "prompt");
	let view = base.view;
	if (promptOnly && !base.view.theme) view = View.parse({ prompt: patch.theme!.prompt });
	else if (patch.theme) {
		const { prompt, theme } = base.view;
		view = View.parse({ theme: { ...(theme ?? { ...DEFAULT_THEME, ...(prompt ? { prompt } : {}) }), ...patch.theme } });
	}
	return { ...base, view, expiresAt: now + SESSION_TTL_MS };
}

/** What a page is told: the view and when it expires. */
export const shown = (r: SessionRecord): SessionView => ({ type: "view", view: r.view, expiresAt: r.expiresAt, ...(r.born !== undefined ? { born: r.born } : {}) });

/** The session's start, for a turn message. */
const bornOf = (r: SessionRecord) => (r.born !== undefined ? { born: r.born } : {});

/** A kept turn as a page replays it. */
const replayed = ({ n, q, events, done, cut }: StoredTurn): SessionTurn => ({ n, q, events, done, ...(cut ? { cut } : {}) });

/** A new session id: 128 random bits, base64url (22 characters). */
export const newSessionId = () => b64url(crypto.getRandomValues(new Uint8Array(16)).buffer as ArrayBuffer);

/** `events` added to a turn's kept log, compacted as the page's reducer
 *  draws them (@whois/chat-protocol/blocks): a text delta joins its
 *  paragraph's first event; a tool line, card, heading, sticker,
 *  suggestion set or note with an id already kept replaces it in place.
 *  Drawn again, the log looks the same as the stream did. Mutates `log`. */
export function compact(log: AskEvent[], events: readonly AskEvent[]): AskEvent[] {
	for (const e of events) {
		const id = e.type !== "error" && "id" in e ? e.id : undefined;
		const at = id === undefined ? -1 : log.findIndex((k) => k.type !== "error" && "id" in k && k.id === id);
		const prev = at >= 0 ? log[at]! : undefined;
		if (!prev) log.push(e);
		// An id belongs to the type that used it first (the page skips the other).
		else if (prev.type !== e.type) continue;
		else if (prev.type === "text" && e.type === "text") log[at] = { ...prev, delta: prev.delta + e.delta };
		else log[at] = e;
	}
	return log;
}

/** Where one session lives: the Durable Object's storage (do.ts), or Maps
 *  in tests (test-support/memory-session.ts). `put` is every save of the
 *  record; turns are kept one per key. `told` hears each message for the
 *  open pages: a change to the view, a turn's start, batch and end. */
export interface SessionStore {
	get(): Promise<SessionRecord | undefined> | SessionRecord | undefined;
	put(r: SessionRecord): Promise<void> | void;
	getTurn(n: number): Promise<StoredTurn | undefined> | StoredTurn | undefined;
	putTurn(t: StoredTurn): Promise<void> | void;
	deleteTurn(n: number): Promise<void> | void;
	/** Every kept turn, in any order. */
	turns(): Promise<StoredTurn[]> | StoredTurn[];
	told?(m: SessionMessage): void;
	now(): number;
}

/** A turn's start: its number, the view and the conversation so far (the
 *  signed state, or null) for the Worker. Or busy: another turn holds the
 *  session (its view, for the answer's `session` event). */
export type Begun = { n: number; view: SessionView; state: unknown } | { busy: true; view: SessionView };

/** One session's methods over its store: what the Durable Object answers
 *  over RPC, and its in-memory twin. */
export class SessionState {
	constructor(private readonly store: SessionStore) {}

	/** The record, or null once it has expired (or never was). */
	async record(): Promise<SessionRecord | null> {
		return alive(await this.store.get(), this.store.now());
	}

	/** The view and its expiry, or null for a session that has expired or
	 *  never was. */
	async read(): Promise<SessionView | null> {
		const r = await this.record();
		return r ? shown(r) : null;
	}

	/** GET /session/<id>: the view, its expiry and the kept turns, oldest
	 *  first; null as read's. */
	async replay(): Promise<SessionView | null> {
		const r = await this.record();
		if (!r) return null;
		const turns = (await this.store.turns()).sort((a, b) => a.n - b.n).map(replayed);
		return { ...shown(r), turns };
	}

	/** What a page's socket is sent as it opens: the view, then each kept
	 *  turn after `after` whole (`start`, and `end` if it's over), so a
	 *  page that read the turns a moment ago misses nothing that happened
	 *  since. Null for a session that has expired or never was. */
	async hello(after = 0): Promise<SessionMessage[] | null> {
		const r = await this.record();
		if (!r) return null;
		const turns = (await this.store.turns()).filter((t) => t.n > after).sort((a, b) => a.n - b.n);
		return [shown(r), ...turns.map((t): TurnMessage => ({ type: "turn", n: t.n, q: t.q, events: t.events, start: true, ...(t.done ? { end: true } : {}), ...bornOf(r) }))];
	}

	/** A turn begins: the question `q` takes the session (starting it if it
	 *  has expired or never was) unless another turn holds it and its lock
	 *  hasn't lapsed. A lapsed turn is ended as `cut`. Every open page is
	 *  told the turn started. */
	async begin(q: string): Promise<Begun> {
		const now = this.store.now();
		const had = await this.record();
		// Started again after it expired: nothing of the old one replays.
		if (!had) for (const t of await this.store.turns()) await this.store.deleteTurn(t.n);
		let r = had ?? fresh(now);
		if (r.lock && r.lock.until > now) return { busy: true, view: shown(r) };
		if (r.lock) await this.end(r, r.lock.n, true);
		const n = (r.last ?? 0) + 1;
		const { agent, ...rest } = r;
		const state = r.state ?? agent ?? null;
		r = { ...rest, ...(state != null ? { state } : {}), last: n, lock: { n, until: now + LOCK_MS }, expiresAt: now + SESSION_TTL_MS };
		await this.store.put(r);
		await this.store.putTurn({ n, q, events: [], done: false, bytes: 2 });
		if (n > KEPT_TURNS) await this.store.deleteTurn(n - KEPT_TURNS);
		this.store.told?.({ type: "turn", n, q, events: [], start: true, ...bornOf(r) });
		return { n, view: shown(r), state };
	}

	/** A batch of turn `n`'s events, as its answer streams: kept (compacted,
	 *  until the turn's bytes run out) and sent to every open page. Ignored
	 *  for a turn that no longer holds the session. */
	async relay(n: number, events: AskEvent[]): Promise<void> {
		const r = await this.record();
		if (!r || r.lock?.n !== n || !events.length) return;
		const t = await this.store.getTurn(n);
		if (!t) return;
		if (!t.cut) {
			const log = compact([...(t.events as AskEvent[])], events);
			const bytes = JSON.stringify(log).length;
			await this.store.putTurn(bytes <= MAX_TURN_BYTES ? { ...t, events: log, bytes } : { ...t, cut: true });
		}
		this.store.told?.({ type: "turn", n, q: t.q, events, ...bornOf(r) });
	}

	/** Turn `n` ends: the conversation's newest `state` kept (when given,
	 *  and no later turn has begun), the lock let go, the expiry a full TTL
	 *  on, and every open page told. Answers the view, with any change the
	 *  turn made; null for a session that has expired or never was. */
	async finish(n: number, state?: unknown): Promise<SessionView | null> {
		const now = this.store.now();
		const r = await this.record();
		if (!r) return null;
		const { agent: _, lock, ...rest } = r;
		const next: SessionRecord = { ...rest, ...(lock && lock.n !== n ? { lock } : {}), expiresAt: now + SESSION_TTL_MS };
		if (state != null && r.last === n) next.state = state;
		else if (rest.state == null && r.agent != null) next.state = r.agent;
		await this.store.put(next);
		await this.end(next, n, false);
		return shown(next);
	}

	/** Marks turn `n` over (`cut`: its Worker never finished it) and tells
	 *  the open pages. */
	private async end(r: SessionRecord, n: number, cut: boolean): Promise<void> {
		const t = await this.store.getTurn(n);
		if (!t || t.done) return;
		await this.store.putTurn({ ...t, done: true, ...(cut ? { cut: true } : {}) });
		this.store.told?.({ type: "turn", n, q: t.q, events: [], end: true, ...bornOf(r) });
	}

	/** Changes the view (a new session if there was none), and tells every
	 *  open page. */
	async apply(patch: ViewPatch): Promise<SessionView> {
		const r = changed(await this.record(), patch, this.store.now());
		await this.store.put(r);
		this.store.told?.(shown(r));
		return shown(r);
	}
}
