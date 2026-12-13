// The conversation so far, held by the visitor's page and signed by the
// Worker, so a follow-up ("and the week before?") reaches the model with the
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
// BOUNDS: the last MAX_TURNS turns, and at most MAX_BYTES serialized; the
// oldest whole turns go first.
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
// This file has no SDK in it (the page imports the schema through events.ts);
// turning a transcript into Anthropic messages is ai/history.ts.

import { z } from "zod";
import { cleanDeep, cleanLine } from "./sanitize";

/** 3: calls' input may hold lists (writing's posts, quote's quotes). */
export const TRANSCRIPT_VERSION = 3;
/** Turns kept: the newest, whole. */
export const MAX_TURNS = 6;
/** The transcript's most, serialized as JSON, in bytes. */
export const MAX_BYTES = 24_000;
/** How long a signed state is good for. */
export const MAX_AGE_MS = 2 * 60 * 60 * 1000;
/** Clock skew allowed for a state from (slightly) the future. */
const SKEW_MS = 60_000;
/** The longest visible answer a turn keeps. */
export const MAX_ANSWER = 2_000;

const Primitive = z.union([z.string().max(600), z.number(), z.boolean()]);
/** A call's input: primitives, lists of them, and lists of small objects of
 *  them (quote's `quotes`), never deeper. */
const InputObject = z.record(z.string().max(64), Primitive);
const InputValue = z.union([Primitive, z.array(z.union([Primitive, InputObject])).max(8)]);

export const TranscriptCall = z.object({ name: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), input: z.record(z.string().max(64), InputValue) }).strict();
export const TranscriptResult = z.object({ content: z.string().max(16_000), error: z.boolean().optional() }).strict();
export const TranscriptRound = z
	.object({ calls: z.array(TranscriptCall).min(1).max(8), results: z.array(TranscriptResult).max(8) })
	.strict()
	.refine((r) => r.calls.length === r.results.length, "every call has its result");
export const TranscriptTurn = z
	.object({ q: z.string().min(1).max(200), rounds: z.array(TranscriptRound).max(4), a: z.string().max(MAX_ANSWER) })
	.strict();
export const Transcript = z.array(TranscriptTurn).max(MAX_TURNS);

/** What the page holds and sends back: the transcript, when it was signed,
 *  and the signature (base64url, 43 characters). */
export const SignedState = z
	.object({
		v: z.literal(TRANSCRIPT_VERSION),
		issuedAt: z.int().nonnegative(),
		cid: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
		turns: z.int().nonnegative().max(1_000_000),
		transcript: Transcript,
		sig: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
	})
	.strict();

export type TranscriptCall = z.infer<typeof TranscriptCall>;
export type TranscriptResult = z.infer<typeof TranscriptResult>;
export type TranscriptRound = z.infer<typeof TranscriptRound>;
export type TranscriptTurn = z.infer<typeof TranscriptTurn>;
export type Transcript = z.infer<typeof Transcript>;
export type SignedState = z.infer<typeof SignedState>;

/** JSON with every object's keys sorted, so the same value always gives the
 *  same bytes. */
export function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (value && typeof value === "object")
		return `{${Object.keys(value)
			.filter((k) => (value as Record<string, unknown>)[k] !== undefined)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
			.join(",")}}`;
	return JSON.stringify(value) ?? "null";
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** The transcript as it's kept: every string cleaned (once, idempotent),
 *  the newest MAX_TURNS turns, then the oldest dropped until it fits in
 *  MAX_BYTES. */
export function bound(transcript: Transcript, maxTurns = MAX_TURNS, maxBytes = MAX_BYTES): Transcript {
	let out = cleanDeep(transcript, cleanLine).slice(-maxTurns);
	while (out.length && bytes(JSON.stringify(out)) > maxBytes) out = out.slice(1);
	return out;
}

/** A turn as it's recorded: its strings cleaned and the answer capped. */
export function turnRecord(q: string, rounds: TranscriptRound[], a: string): TranscriptTurn {
	return cleanDeep({ q: q.slice(0, 200), rounds: rounds.slice(0, 4), a: cleanLine(a, { collapse: true, max: MAX_ANSWER }) }, cleanLine);
}

const b64url = (buf: ArrayBuffer) =>
	btoa(String.fromCharCode(...new Uint8Array(buf)))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");

function unb64url(s: string): Uint8Array<ArrayBuffer> | null {
	try {
		const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
		return Uint8Array.from(bin, (c) => c.charCodeAt(0));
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
export type Refusal = "shape" | "version" | "expired" | "signature";

/** The transcript a state carries, if the Worker signed it, recently, in
 *  this version; else why not. Never throws. */
export async function verify(
	key: CryptoKey,
	raw: unknown,
	now = Date.now(),
): Promise<({ ok: true; transcript: Transcript } & Conversation) | { ok: false; reason: Refusal }> {
	if (raw && typeof raw === "object" && "v" in raw && (raw as { v: unknown }).v !== TRANSCRIPT_VERSION) return { ok: false, reason: "version" };
	const p = SignedState.safeParse(raw);
	if (!p.success) return { ok: false, reason: "shape" };
	const { v, issuedAt, cid, turns, transcript, sig } = p.data;
	if (issuedAt > now + SKEW_MS || now - issuedAt > MAX_AGE_MS) return { ok: false, reason: "expired" };
	const mac = unb64url(sig);
	if (!mac) return { ok: false, reason: "signature" };
	try {
		const good = await crypto.subtle.verify("HMAC", key, mac, signed(v, issuedAt, { cid, turns }, transcript));
		return good ? { ok: true, transcript, cid, turns } : { ok: false, reason: "signature" };
	} catch {
		return { ok: false, reason: "signature" };
	}
}
