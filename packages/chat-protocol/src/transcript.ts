// The signed conversation's shape, as the `state` event carries it: the page
// holds it and sends it back, the Worker signs and verifies it
// (worker/src/core/transcript.ts, which says what a turn keeps and why).

import { z } from "zod";

/** 3: calls' input may hold lists (writing's posts, quote's quotes). */
export const TRANSCRIPT_VERSION = 3;
/** Turns kept: the newest, whole. */
export const MAX_TURNS = 6;
/** The longest visible answer a turn keeps. */
export const MAX_ANSWER = 2_000;
/** Rounds a turn keeps, calls (and results) a round keeps, and the longest
 *  result's content. */
export const MAX_ROUNDS = 4;
export const MAX_CALLS = 8;
export const MAX_RESULT = 16_000;

const Primitive = z.union([z.string().max(600), z.number(), z.boolean()]);
/** A call's input: primitives, lists of them, and lists of small objects of
 *  them (quote's `quotes`), never deeper. */
const InputObject = z.record(z.string().max(64), Primitive);
const InputValue = z.union([Primitive, z.array(z.union([Primitive, InputObject])).max(8)]);

export const TranscriptCall = z.object({ name: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), input: z.record(z.string().max(64), InputValue) }).strict();
export const TranscriptResult = z.object({ content: z.string().max(MAX_RESULT), error: z.boolean().optional() }).strict();
export const TranscriptRound = z
	.object({ calls: z.array(TranscriptCall).min(1).max(MAX_CALLS), results: z.array(TranscriptResult).max(MAX_CALLS) })
	.strict()
	.refine((r) => r.calls.length === r.results.length, "every call has its result");
export const TranscriptTurn = z
	.object({ q: z.string().min(1).max(200), rounds: z.array(TranscriptRound).max(MAX_ROUNDS), a: z.string().max(MAX_ANSWER) })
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
