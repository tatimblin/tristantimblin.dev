// A session's rules, apart from its Durable Object (do.ts) so tests run
// them without the runtime: what it keeps, when it expires, and what a
// change does. The contract (the view, the presets, the TTL) is
// @whois/chat-protocol/session.

import { DEFAULT_VIEW, SESSION_TTL_MS, View, type SessionView } from "@whois/chat-protocol/session";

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

/** The record, or null once it has expired (or never was). */
export const alive = (r: SessionRecord | undefined | null, now: number): SessionRecord | null => (r && r.expiresAt > now ? r : null);

/** A change to the view: merged over what's there (or a fresh record),
 *  checked by the view's schema, and the expiry pushed back to a full TTL
 *  from now. Throws for a patch the schema refuses. */
export function changed(r: SessionRecord | null, patch: Partial<View>, now: number): SessionRecord {
	const base = r ?? fresh(now);
	return { ...base, view: View.parse({ ...base.view, ...patch }), expiresAt: now + SESSION_TTL_MS };
}

/** What a page is told: the view and when it expires. */
export const shown = (r: SessionRecord): SessionView => ({ type: "view", view: r.view, expiresAt: r.expiresAt });

/** A new session id: 128 random bits, base64url (22 characters). */
export function newSessionId(): string {
	const b = crypto.getRandomValues(new Uint8Array(16));
	return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
