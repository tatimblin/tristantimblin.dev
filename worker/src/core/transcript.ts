// The conversation so far, kept by its session (session/core.ts) and signed
// by the Worker, so a follow-up ("and the week before?") reaches the model with the
// turns before it, and nobody can write earlier "Tristan" turns of their own.
//
// WHAT A TURN KEEPS: what the model needs to go on, and nothing it didn't
// see or the visitor didn't see.
// - `q`: the question as asked (cleaned, at most 200 characters).
// - `rounds`: each round of tools, the calls as they ran (the parsed input)
//   with the results the model read (already cleaned; `error` when the call
//   failed or didn't fit). A suggestion's fixed call is a round too, so a
//   follow-up to a clicked suggestion works the same.
// - `a`: the words the visitor saw: the sentences released, or the template
//   or fixed text shown instead. Never model text that wasn't shown, and no
//   thinking blocks: earlier turns go back without them (removing all of a
//   conversation's thinking blocks is allowed; editing a turn that keeps
//   them isn't), and this turn's own go back within the turn, as they came.
//
// BOUNDS: whatever the protocol's Transcript schema allows (MAX_TURNS turns,
// calls and results per round, a result's length, ...), and at most
// MAX_BYTES serialized; the oldest whole turns go first. Signing parses with
// the same schema verify() does, so a signed state always verifies.
//
// THE CONVERSATION: `cid`, a random id made on its first turn and kept for
// every turn after (the logs carry it, never an IP), and `turns`, how many
// turns it has had in all (the transcript keeps only the newest), so a
// conversation's turn cap (handler.ts) can't be dodged by its bounds.
//
// SIGNING: HMAC-SHA256 (WebCrypto) over the canonical JSON (keys sorted) of
// `{ v, issuedAt, cid, turns, transcript }`, keyed by CHAT_SIGNING_KEY. A state that
// doesn't parse, has another version, is older than MAX_AGE_MS (or from the
// future), or whose signature doesn't match, is refused: the conversation
// starts over. Every string is cleaned as an event's are (cleanLine) before
// signing, so the server's own event check and the page's parse, which clean
// again, leave the signed bytes as they are.
//
// The schemas are the protocol's (@whois/chat-protocol/transcript); turning a
// transcript into Anthropic messages is ai/history.ts.

import { cleanDeep, cleanLine } from "@whois/chat-protocol/sanitize";
import {
	MAX_ANSWER,
	MAX_CALLS,
	MAX_RESULT,
	MAX_ROUNDS,
	SignedState,
	TRANSCRIPT_VERSION,
	Transcript,
	type TranscriptRound,
	type TranscriptTurn,
} from "@whois/chat-protocol/transcript";

/** The transcript's most, serialized as JSON, in bytes. */
export const MAX_BYTES = 24_000;
/** How long a signed state is good for. */
export const MAX_AGE_MS = 2 * 60 * 60 * 1000;
/** Clock skew allowed for a state from (slightly) the future. */
const SKEW_MS = 60_000;

/** JSON with every object's keys sorted and its unset (null) fields left
 *  out, so the same value always gives the same bytes, and a call recorded
 *  without its nulls keys as the call it was. */
export function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (value && typeof value === "object")
		return `{${Object.keys(value)
			.filter((k) => (value as Record<string, unknown>)[k] != null)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
			.join(",")}}`;
	return JSON.stringify(value) ?? "null";
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** The transcript as it's kept: every string cleaned (once, idempotent),
 *  then the oldest turns dropped until it passes the schema and fits in
 *  MAX_BYTES. */
export function bound(transcript: Transcript, maxBytes = MAX_BYTES): Transcript {
	let out = cleanDeep(transcript, cleanLine);
	while (out.length && (!Transcript.safeParse(out).success || bytes(JSON.stringify(out)) > maxBytes)) out = out.slice(1);
	return out;
}

/** A turn as it's recorded: its strings cleaned, a call's unset (null)
 *  fields left out, and capped to the schema's limits (the answer and each
 *  result cut short, a round's most recent calls), so a big turn never costs
 *  the conversation its earlier turns. */
export function turnRecord(q: string, rounds: TranscriptRound[], a: string): TranscriptTurn {
	// Past the cap (show's round after four of tools), the last round stays:
	// what was on screen.
	const kept = (rounds.length > MAX_ROUNDS ? [...rounds.slice(0, MAX_ROUNDS - 1), rounds.at(-1)!] : rounds).map((r) => ({
		calls: r.calls.slice(-MAX_CALLS).map((c) => ({ ...c, input: Object.fromEntries(Object.entries(c.input).filter(([, v]) => v !== null)) })),
		results: r.results.slice(-MAX_CALLS).map((x) => ({ ...x, content: cleanLine(x.content, { max: MAX_RESULT }) })),
	}));
	return cleanDeep({ q: q.slice(0, 200), rounds: kept, a: cleanLine(a, { collapse: true, max: MAX_ANSWER }) }, cleanLine);
}

// The TC39 base64 methods (workerd and Bun have them); TypeScript types
// them from 6.0's lib.esnext.typedarrays.
declare global {
	interface Uint8Array {
		toBase64(options?: { alphabet?: "base64" | "base64url"; omitPadding?: boolean }): string;
	}
	interface Uint8ArrayConstructor {
		fromBase64(s: string, options?: { alphabet?: "base64" | "base64url"; lastChunkHandling?: "loose" | "strict" | "stop-before-partial" }): Uint8Array<ArrayBuffer>;
	}
}

export const b64url = (buf: ArrayBuffer) => new Uint8Array(buf).toBase64({ alphabet: "base64url", omitPadding: true });

export function unb64url(s: string): Uint8Array<ArrayBuffer> | null {
	try {
		return Uint8Array.fromBase64(s, { alphabet: "base64url" });
	} catch {
		return null;
	}
}

const signed = (v: number, issuedAt: number, c: Conversation, transcript: Transcript) =>
	new TextEncoder().encode(canonical({ v, issuedAt, cid: c.cid, turns: c.turns, transcript }));

/** Which conversation a state belongs to, and how many turns it has had. */
export interface Conversation {
	cid: string;
	turns: number;
}

/** A new conversation id: 12 random bytes, base64url (16 characters). */
export const newCid = () => b64url(crypto.getRandomValues(new Uint8Array(12)).buffer as ArrayBuffer);

/** An HMAC-SHA256 key from a secret string. */
export const importKey = (secret: string) =>
	crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

/** A random key, for local dev without a secret: transcripts signed with it
 *  die with the isolate. */
export const randomKey = () => crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]) as Promise<CryptoKey>;

/** Signs a transcript (bounded first) as of `now`, for a conversation (a
 *  new one, counting the transcript's turns, by default). */
export async function sign(key: CryptoKey, transcript: Transcript, now = Date.now(), c: Conversation = { cid: newCid(), turns: transcript.length }): Promise<SignedState> {
	const t = bound(transcript);
	const issuedAt = Math.floor(now);
	const mac = await crypto.subtle.sign("HMAC", key, signed(TRANSCRIPT_VERSION, issuedAt, c, t));
	return { v: TRANSCRIPT_VERSION, issuedAt, cid: c.cid, turns: c.turns, transcript: t, sig: b64url(mac) };
}

/** Why a state was refused. */
type Refusal = "shape" | "version" | "expired" | "signature";

/** The transcript a state carries, if the Worker signed it, recently (in
 *  `maxAgeMs`: a session, which only the Worker writes, keeps its state as
 *  long as it lasts), in this version; else why not. Never throws. */
export async function verify(
	key: CryptoKey,
	raw: unknown,
	now = Date.now(),
	maxAgeMs = MAX_AGE_MS,
): Promise<({ ok: true; transcript: Transcript } & Conversation) | { ok: false; reason: Refusal }> {
	if (raw && typeof raw === "object" && "v" in raw && (raw as { v: unknown }).v !== TRANSCRIPT_VERSION) return { ok: false, reason: "version" };
	const p = SignedState.safeParse(raw);
	if (!p.success) return { ok: false, reason: "shape" };
	const { v, issuedAt, cid, turns, transcript, sig } = p.data;
	if (issuedAt > now + SKEW_MS || now - issuedAt > maxAgeMs) return { ok: false, reason: "expired" };
	const mac = unb64url(sig);
	if (!mac) return { ok: false, reason: "signature" };
	try {
		const good = await crypto.subtle.verify("HMAC", key, mac, signed(v, issuedAt, { cid, turns }, transcript));
		return good ? { ok: true, transcript, cid, turns } : { ok: false, reason: "signature" };
	} catch {
		return { ok: false, reason: "signature" };
	}
}
