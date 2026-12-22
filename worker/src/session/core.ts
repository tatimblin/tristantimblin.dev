// A session's rules, apart from its Durable Object (do.ts) so tests run
// them without the runtime: what it keeps, when it expires, one turn at a
// time, and what each change tells the open pages. The contract (the view,
// the turns, the socket's messages, the TTL) is
// @whois/chat-protocol/session, the theme it holds
// @whois/chat-protocol/theme.
//
// A session is a conversation, for pages and agents alike: its signed
// state and a replay log of its turns. One turn at a time: `begin` takes a
// lock with a deadline (a Worker that dies frees it), `relay` keeps and
// broadcasts each batch, `finish` keeps the state and lets go. A turn's
// log is compacted and bounded in bytes to fit a Durable Object value.

import { DEFAULT_VIEW, SESSION_TTL_MS, View, type SessionMessage, type SessionTurn, type SessionView, type TurnMessage, type ViewPatch } from "@whois/chat-protocol/session";
import { DEFAULT_THEME } from "@whois/chat-protocol/theme";
import type { AskEvent } from "@whois/chat-protocol/events";
import { upgradeWidget } from "@whois/chat-protocol/parts/upgrade";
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
 *  number. `lock`: the turn in flight, and when it lapses. */
export interface SessionRecord {
	view: View;
	expiresAt: number;
	state?: unknown;
	last?: number;
	lock?: { n: number; until: number };
}

/** One turn as kept (one key each): what replays it. */
export type StoredTurn = SessionTurn;

/** A new session's record. */
export const fresh = (now: number): SessionRecord => ({ view: { ...DEFAULT_VIEW }, expiresAt: now + SESSION_TTL_MS });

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
export const shown = (r: SessionRecord): SessionView => ({ type: "view", view: r.view, expiresAt: r.expiresAt });

/** Who asked a turn, on its messages: the asking page skips them. */
const fromOf = (t: StoredTurn) => (t.from ? { from: t.from } : {});

/** A kept turn as it's sent: a widget of an old kind (kept before card@1)
 *  as the card@1 it upgrades to, so a page reads only the kinds the tools
 *  draw now. */
const sent = (t: StoredTurn): StoredTurn => ({ ...t, events: t.events.map((e) => ((e as AskEvent).type === "widget" ? upgradeWidget(e as Extract<AskEvent, { type: "widget" }>) : e)) });

/** A new session id: 128 random bits, base64url (22 characters). */
export const newSessionId = () => b64url(crypto.getRandomValues(new Uint8Array(16)).buffer as ArrayBuffer);

/** `events` added to a turn's kept log, compacted as the page's reducer
 *  draws them (@whois/chat-protocol/blocks): a text delta joins its
 *  paragraph's first event; a tool line, card, heading,
 *  suggestion set or note with an id already kept replaces it in place;
 *  a remove takes what its id drew out.
 *  Drawn again, the log looks the same as the stream did. Mutates `log`. */
export function compact(log: AskEvent[], events: readonly AskEvent[]): AskEvent[] {
	for (const e of events) {
		const id = e.type !== "error" && "id" in e ? e.id : undefined;
		const at = id === undefined ? -1 : log.findIndex((k) => k.type !== "error" && "id" in k && k.id === id);
		const prev = at >= 0 ? log[at]! : undefined;
		// A card taken off (show's swap): gone from the replay too.
		if (e.type === "remove") {
			if (prev) log.splice(at, 1);
		} else if (!prev) log.push(e);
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
 *  session (its view, for the answer's `session` event). Or gone: the
 *  session named has expired, and the Worker makes a new one instead. */
export type Begun = { n: number; view: SessionView; state: unknown } | { busy: true; view: SessionView } | { gone: true };

/** A page's socket as it opens: what it is sent first, or why it's refused. */
export type Opened = { hello: SessionMessage[] } | { status: 404 | 429 };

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
		const turns = (await this.store.turns()).sort((a, b) => a.n - b.n).map(sent);
		return { ...shown(r), turns };
	}

	/** A page's socket opening, `count` already open: refused past
	 *  MAX_SOCKETS (429) or for a session that has expired (404); else what
	 *  it's sent first: the view, then each kept turn after `after` whole
	 *  (`start`, and `end` if it's over), so a page that read the turns a
	 *  moment ago misses nothing that happened since. */
	async open(count: number, after = 0): Promise<Opened> {
		if (count >= MAX_SOCKETS) return { status: 429 };
		const r = await this.record();
		if (!r) return { status: 404 };
		const turns = (await this.store.turns()).filter((t) => t.n > after).sort((a, b) => a.n - b.n).map(sent);
		return { hello: [shown(r), ...turns.map((t): TurnMessage => ({ type: "turn", n: t.n, q: t.q, events: t.events, start: true, ...(t.done ? { end: true } : {}), ...fromOf(t) }))] };
	}

	/** A turn begins: the question `q`, asked by page `from`, takes the
	 *  session unless another turn holds it and its lock hasn't lapsed (a
	 *  lapsed turn is ended as `cut`). `create`: a new session's first turn;
	 *  otherwise a session that has expired is `gone` (its id isn't used
	 *  again). Every open page is told the turn started. */
	async begin(q: string, from?: string, create = false): Promise<Begun> {
		const now = this.store.now();
		const had = await this.record();
		if (!had && !create) return { gone: true };
		let r = had ?? fresh(now);
		if (r.lock && r.lock.until > now) return { busy: true, view: shown(r) };
		if (r.lock) await this.end(r.lock.n, true);
		const n = (r.last ?? 0) + 1;
		r = { ...r, last: n, lock: { n, until: now + LOCK_MS }, expiresAt: now + SESSION_TTL_MS };
		await this.store.put(r);
		const t: StoredTurn = { n, q, events: [], done: false, ...(from ? { from } : {}) };
		await this.store.putTurn(t);
		if (n > KEPT_TURNS) await this.store.deleteTurn(n - KEPT_TURNS);
		this.store.told?.({ type: "turn", n, q, events: [], start: true, ...fromOf(t) });
		return { n, view: shown(r), state: r.state ?? null };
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
			await this.store.putTurn(JSON.stringify(log).length <= MAX_TURN_BYTES ? { ...t, events: log } : { ...t, cut: true });
		}
		this.store.told?.({ type: "turn", n, q: t.q, events, ...fromOf(t) });
	}

	/** Turn `n` ends: the conversation's newest `state` kept (when given,
	 *  and no later turn has begun), the lock let go, the expiry a full TTL
	 *  on, and every open page told. Answers the view, with any change the
	 *  turn made; null for a session that has expired or never was. */
	async finish(n: number, state?: unknown): Promise<SessionView | null> {
		const now = this.store.now();
		const r = await this.record();
		if (!r) return null;
		const { lock, ...rest } = r;
		const next: SessionRecord = { ...rest, ...(lock && lock.n !== n ? { lock } : {}), expiresAt: now + SESSION_TTL_MS };
		if (state != null && r.last === n) next.state = state;
		await this.store.put(next);
		await this.end(n, false);
		return shown(next);
	}

	/** Marks turn `n` over (`cut`: its Worker never finished it) and tells
	 *  the open pages. */
	private async end(n: number, cut: boolean): Promise<void> {
		const t = await this.store.getTurn(n);
		if (!t || t.done) return;
		await this.store.putTurn({ ...t, done: true, ...(cut ? { cut: true } : {}) });
		this.store.told?.({ type: "turn", n, q: t.q, events: [], end: true, ...fromOf(t) });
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
