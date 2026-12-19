// A session's rules, apart from its Durable Object (do.ts) so tests run
// them without the runtime: what it keeps, when it expires, and what a
// change does. The contract (the view, the TTL) is
// @whois/chat-protocol/session, the theme it holds
// @whois/chat-protocol/theme.

import { DEFAULT_VIEW, SESSION_TTL_MS, View, type SessionView, type ViewPatch } from "@whois/chat-protocol/session";
import { b64url } from "../core/transcript";

/** What a session keeps. `agent` is the conversation an agent is having in
 *  it over A2A: the signed state its last answer ended with
 *  (core/transcript.ts), which the session holds for the agent the way a
 *  page holds its own in sessionStorage. */
export interface SessionRecord {
	view: View;
	expiresAt: number;
	agent?: unknown;
}

/** A new session's record. */
export const fresh = (now: number): SessionRecord => ({ view: { ...DEFAULT_VIEW }, expiresAt: now + SESSION_TTL_MS });

/** The record, or null once it has expired (or never was). A record
 *  whose view no longer parses (one an older Worker kept, from before
 *  themes were palettes) is dropped, not migrated: gone, like an expired one. */
export const alive = (r: SessionRecord | undefined | null, now: number): SessionRecord | null => (r && r.expiresAt > now && View.safeParse(r.view).success ? r : null);

/** A change to the view: the theme's fields merged over what's there (or
 *  a fresh record), checked by the view's schema, and the expiry pushed
 *  back to a full TTL from now. Throws for a patch the schema refuses. */
export function changed(r: SessionRecord | null, patch: ViewPatch, now: number): SessionRecord {
	const base = r ?? fresh(now);
	const view = View.parse({ ...base.view, theme: { ...base.view.theme, ...patch.theme } });
	return { ...base, view, expiresAt: now + SESSION_TTL_MS };
}

/** What a page is told: the view and when it expires. */
export const shown = (r: SessionRecord): SessionView => ({ type: "view", view: r.view, expiresAt: r.expiresAt });

/** A new session id: 128 random bits, base64url (22 characters). */
export const newSessionId = () => b64url(crypto.getRandomValues(new Uint8Array(16)).buffer as ArrayBuffer);

/** Where one session's record lives: the Durable Object's storage (do.ts),
 *  or a Map in tests (test-support/memory-session.ts). `put` is every save;
 *  `told` hears each change to the view (the open pages). */
export interface SessionStore {
	get(): Promise<SessionRecord | undefined> | SessionRecord | undefined;
	put(r: SessionRecord): Promise<void> | void;
	told?(v: SessionView): void;
	now(): number;
}

/** What an agent's turn starts from: the view, and its conversation so far. */
export interface SessionStart {
	view: SessionView;
	agent: unknown;
}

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

	/** An agent's turn begins: the view and its conversation, starting the
	 *  session if it has expired or never was. Moves nothing on. */
	async begin(): Promise<SessionStart> {
		let r = await this.record();
		if (!r) await this.store.put((r = fresh(this.store.now())));
		return { view: shown(r), agent: r.agent ?? null };
	}

	/** Changes the view (a new session if there was none), and tells every
	 *  open page. */
	async apply(patch: ViewPatch): Promise<SessionView> {
		const r = changed(await this.record(), patch, this.store.now());
		await this.store.put(r);
		this.store.told?.(shown(r));
		return shown(r);
	}

	/** An agent's turn ends: keeps its newest conversation state (null drops
	 *  it) and answers the view, with any change the turn made. Doesn't move
	 *  the expiry: only a change to the view does. A session that has
	 *  expired, or never was, keeps nothing. */
	async finish(state: unknown): Promise<SessionView | null> {
		const r = await this.record();
		if (!r) return null;
		const { agent: _, ...rest } = r;
		await this.store.put(state != null ? { ...rest, agent: state } : rest);
		return shown(r);
	}
}
