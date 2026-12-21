// The signed conversation's shape, as the `state` event carries it: the page
// holds it and sends it back, the Worker signs and verifies it
// (worker/src/core/transcript.ts, which says what a turn keeps and why).

import * as z from "zod/mini";

/** 4: a verb's capability's call is the verb and its arguments
 *  (`{ verb, sort, … }`), no longer a view; a conversation kept before is
 *  dropped, not replayed. 3: calls' input may hold lists (writing's posts,
 *  quote's quotes). */
export const TRANSCRIPT_VERSION = 4;
/** Turns kept: the newest, whole. */
export const MAX_TURNS = 6;
/** The longest visible answer a turn keeps. */
export const MAX_ANSWER = 2_000;
/** Rounds a turn keeps, calls (and results) a round keeps, and the longest
 *  result's content. */
export const MAX_ROUNDS = 4;
export const MAX_CALLS = 8;
export const MAX_RESULT = 16_000;

const Primitive = z.union([z.string().check(z.maxLength(600)), z.number(), z.boolean()]);
/** A call's input: primitives, lists of them, and lists of small objects of
 *  them (quote's `quotes`), never deeper. */
const InputObject = z.record(z.string().check(z.maxLength(64)), Primitive);
const InputValue = z.union([Primitive, z.array(z.union([Primitive, InputObject])).check(z.maxLength(8))]);

const TranscriptCall = z.strictObject({ name: z.string().check(z.regex(/^[a-z][a-z0-9_]{0,63}$/)), input: z.record(z.string().check(z.maxLength(64)), InputValue) });
const TranscriptResult = z.strictObject({ content: z.string().check(z.maxLength(MAX_RESULT)), error: z.optional(z.boolean()) });
export const TranscriptRound = z
	.strictObject({ calls: z.array(TranscriptCall).check(z.minLength(1), z.maxLength(MAX_CALLS)), results: z.array(TranscriptResult).check(z.maxLength(MAX_CALLS)) })
	.check(z.refine((r) => r.calls.length === r.results.length, "every call has its result"));
export const TranscriptTurn = z.strictObject({
	q: z.string().check(z.minLength(1), z.maxLength(200)),
	rounds: z.array(TranscriptRound).check(z.maxLength(MAX_ROUNDS)),
	a: z.string().check(z.maxLength(MAX_ANSWER)),
});
export const Transcript = z.array(TranscriptTurn).check(z.maxLength(MAX_TURNS));

/** What the page holds and sends back: the transcript, when it was signed,
 *  and the signature (base64url, 43 characters). */
export const SignedState = z.strictObject({
	v: z.literal(TRANSCRIPT_VERSION),
	issuedAt: z.int().check(z.nonnegative()),
	cid: z.string().check(z.regex(/^[A-Za-z0-9_-]{16}$/)),
	turns: z.int().check(z.nonnegative(), z.lte(1_000_000)),
	transcript: Transcript,
	sig: z.string().check(z.regex(/^[A-Za-z0-9_-]{43}$/)),
});

type TranscriptCall = z.infer<typeof TranscriptCall>;
type TranscriptResult = z.infer<typeof TranscriptResult>;
export type TranscriptRound = z.infer<typeof TranscriptRound>;
export type TranscriptTurn = z.infer<typeof TranscriptTurn>;
export type Transcript = z.infer<typeof Transcript>;
export type SignedState = z.infer<typeof SignedState>;
