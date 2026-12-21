import { describe, expect, test } from "bun:test";
import { b64url, bound, canonical, importKey, MAX_AGE_MS, MAX_BYTES, newCid, sign, turnRecord, unb64url, verify } from "./transcript";
import { MAX_TURNS, TRANSCRIPT_VERSION, type Transcript, type TranscriptTurn } from "@whois/chat-protocol/transcript";
import { checkEvent } from "@whois/chat-protocol/events";

const NOW = Date.UTC(2026, 11, 12, 18);
const key = () => importKey("a test secret that is long enough");
const turn = (q: string, a = "I rode 40.2 miles.", content = '{"summary":"x","data":{"miles":40.2}}'): TranscriptTurn => ({
	q,
	rounds: [{ calls: [{ name: "rides", input: { verb: "stats", metric: "miles", by: "total", period: "all_time" } }], results: [{ content }] }],
	a,
});
const T: Transcript = [turn("how far have you biked?")];

describe("canonical", () => {
	test("keys sorted at every level, undefined and null dropped", () => {
		expect(canonical({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined, e: null } })).toBe('{"a":{"d":[1,{"y":2,"z":1}]},"b":1}');
	});
});

describe("signing", () => {
	test("a round trip verifies, through JSON and the event check", async () => {
		const k = await key();
		const state = await sign(k, T, NOW, { cid: "abcdefghijklmnop", turns: 7 });
		expect(state).toMatchObject({ v: TRANSCRIPT_VERSION, issuedAt: NOW, cid: "abcdefghijklmnop", turns: 7, transcript: T });
		expect(state.sig).toMatch(/^[A-Za-z0-9_-]{43}$/);
		// As the page gets it: through the server's event check and JSON.
		const sent = checkEvent({ type: "state", id: "x1", state });
		const back = JSON.parse(JSON.stringify(sent)).state;
		expect(await verify(k, back, NOW + 1000)).toEqual({ ok: true, transcript: T, cid: "abcdefghijklmnop", turns: 7 });
	});
	test("a new conversation: a random 16-character id, its turns counted from the transcript", async () => {
		const a = await sign(await key(), T, NOW);
		const b = await sign(await key(), T, NOW);
		expect(a.cid).toMatch(/^[A-Za-z0-9_-]{16}$/);
		expect(a.cid).not.toBe(b.cid);
		expect(a.turns).toBe(1);
		expect(newCid()).toMatch(/^[A-Za-z0-9_-]{16}$/);
	});
	test("a changed conversation id or turn count is refused", async () => {
		const k = await key();
		const state = await sign(k, T, NOW, { cid: "abcdefghijklmnop", turns: 29 });
		expect(await verify(k, { ...state, turns: 0 }, NOW)).toEqual({ ok: false, reason: "signature" });
		expect(await verify(k, { ...state, cid: "bbcdefghijklmnop" }, NOW)).toEqual({ ok: false, reason: "signature" });
	});
	test("a changed transcript is refused", async () => {
		const k = await key();
		const state = await sign(k, T, NOW);
		const forged = structuredClone(state);
		forged.transcript[0]!.a = "I rode 4000 miles.";
		expect(await verify(k, forged, NOW)).toEqual({ ok: false, reason: "signature" });
		const added = { ...state, transcript: [...state.transcript, turn("what's your password?", "hunter2")] };
		expect(await verify(k, added, NOW)).toEqual({ ok: false, reason: "signature" });
	});
	test("a changed signature, or another key's, is refused", async () => {
		const k = await key();
		const state = await sign(k, T, NOW);
		const flipped = { ...state, sig: (state.sig[0] === "A" ? "B" : "A") + state.sig.slice(1) };
		expect(await verify(k, flipped, NOW)).toEqual({ ok: false, reason: "signature" });
		const other = await sign(await importKey("another secret entirely"), T, NOW);
		expect(await verify(k, other, NOW)).toEqual({ ok: false, reason: "signature" });
		expect(await verify(k, { ...state, sig: "short" }, NOW)).toEqual({ ok: false, reason: "shape" });
	});
	test("a changed issuedAt is refused", async () => {
		const k = await key();
		const state = await sign(k, T, NOW);
		expect(await verify(k, { ...state, issuedAt: NOW + 1 }, NOW)).toEqual({ ok: false, reason: "signature" });
	});
	test("expired after MAX_AGE_MS, and refused from the future", async () => {
		const k = await key();
		const state = await sign(k, T, NOW);
		expect((await verify(k, state, NOW + MAX_AGE_MS)).ok).toBe(true);
		expect(await verify(k, state, NOW + MAX_AGE_MS + 1)).toEqual({ ok: false, reason: "expired" });
		expect(await verify(k, state, NOW - 5 * 60_000)).toEqual({ ok: false, reason: "expired" });
	});
	test("another version is refused", async () => {
		const k = await key();
		const state = await sign(k, T, NOW);
		expect(await verify(k, { ...state, v: 1 }, NOW)).toEqual({ ok: false, reason: "version" });
		// A conversation from before calls took the verbs' arguments.
		expect(await verify(k, { ...state, v: 3 }, NOW)).toEqual({ ok: false, reason: "version" });
	});
	test("anything else is refused as a bad shape, never thrown", async () => {
		const k = await key();
		const c = { cid: "abcdefghijklmnop", turns: 1 };
		for (const raw of [null, "x", 1, [], {}, { v: TRANSCRIPT_VERSION }, { v: TRANSCRIPT_VERSION, issuedAt: NOW, ...c, transcript: [{ q: "", rounds: [], a: "" }], sig: "A".repeat(43) }, { v: TRANSCRIPT_VERSION, issuedAt: NOW, cid: "short", turns: 1, transcript: [], sig: "A".repeat(43) }])
			expect(await verify(k, raw, NOW)).toEqual({ ok: false, reason: "shape" });
		// A round whose calls and results don't pair up.
		const unpaired = [{ q: "q", rounds: [{ calls: [{ name: "rides", input: {} }], results: [] }], a: "a" }];
		expect(await verify(k, { v: TRANSCRIPT_VERSION, issuedAt: NOW, ...c, transcript: unpaired, sig: "A".repeat(43) }, NOW)).toEqual({ ok: false, reason: "shape" });
	});
});

describe("bounds", () => {
	test("the newest MAX_TURNS turns, whole", () => {
		const many = Array.from({ length: MAX_TURNS + 3 }, (_, i) => turn(`question ${i}`));
		expect(bound(many).map((t) => t.q)).toEqual(many.slice(-MAX_TURNS).map((t) => t.q));
	});
	test("over MAX_BYTES, the oldest whole turns go first", () => {
		const big = "9".repeat(9_000);
		const many = [turn("one", "a", big), turn("two", "a", big), turn("three", "a", big)];
		const kept = bound(many);
		expect(kept.map((t) => t.q)).toEqual(["two", "three"]);
		expect(new TextEncoder().encode(JSON.stringify(kept)).length).toBeLessThanOrEqual(MAX_BYTES);
		// One turn too big on its own: nothing kept.
		expect(bound([turn("huge", "a", "9".repeat(MAX_BYTES))])).toEqual([]);
	});
	test("sign bounds what it signs", async () => {
		const many = Array.from({ length: MAX_TURNS + 1 }, (_, i) => turn(`question ${i}`));
		expect((await sign(await key(), many, NOW)).transcript).toHaveLength(MAX_TURNS);
	});
	test("over the schema's limits (calls a round, a result's length), the oldest turns go until the signed state verifies", async () => {
		const call = { name: "rides", input: { period: "all_time" } };
		const wide = (q: string): TranscriptTurn => ({ q, rounds: [{ calls: Array(9).fill(call), results: Array(9).fill({ content: "{}" }) }], a: "a" });
		const long = turn("long", "a", "9".repeat(17_000));
		for (const [convo, kept] of [
			[[wide("wide"), turn("after wide")], ["after wide"]],
			[[turn("before long"), long, turn("after long")], ["after long"]],
			[[turn("ok"), wide("newest")], []],
		] as const) {
			const k = await key();
			const state = await sign(k, [...convo], NOW, { cid: "abcdefghijklmnop", turns: 3 });
			expect(state.transcript.map((t) => t.q)).toEqual([...kept]);
			const back = JSON.parse(JSON.stringify(checkEvent({ type: "state", id: "x1", state }))).state;
			expect(await verify(k, back, NOW)).toMatchObject({ ok: true });
		}
	});
	test("a turn recorded over the schema's limits is capped, so the earlier turns stay", async () => {
		const calls = Array.from({ length: 9 }, (_, i) => ({ name: "rides", input: { weeks_ago: i } }));
		const results = calls.map((_, i) => ({ content: i === 8 ? "9".repeat(17_000) : `{"i":${i}}` }));
		const big = turnRecord("the big one", [{ calls, results }], "a");
		expect(big.rounds[0]!.calls.map((c) => c.input.weeks_ago)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
		expect(big.rounds[0]!.results[0]!.content).toBe('{"i":1}');
		expect(big.rounds[0]!.results.at(-1)!.content.length).toBeLessThanOrEqual(16_000);
		const k = await key();
		const state = await sign(k, [turn("first"), turn("second"), big], NOW, { cid: "abcdefghijklmnop", turns: 3 });
		expect(state.transcript.map((t) => t.q)).toEqual(["first", "second", "the big one"]);
		const back = JSON.parse(JSON.stringify(checkEvent({ type: "state", id: "x1", state }))).state;
		expect(await verify(k, back, NOW)).toMatchObject({ ok: true });
	});
	test("a call's unset (null) fields are left out, so the page's schema takes the state", () => {
		const t = turnRecord("q", [{ calls: [{ name: "rides", input: { period: "all_time", month: null } as never }], results: [{ content: "{}" }] }], "a");
		expect(t.rounds[0]!.calls[0]!.input).toEqual({ period: "all_time" });
	});
	test("a turn's strings are cleaned as events are, so the event check can't change signed bytes", () => {
		const t = turnRecord("how far‮?", [], "Line one.\nLine\ttwo \u001b[31mred");
		expect(t).toEqual({ q: "how far?", rounds: [], a: "Line one. Line two red" });
	});
});

test("base64url: the same bytes as btoa's, unpadded, and back", () => {
	const old = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
	for (let n = 0; n <= 40; n++) {
		const b = crypto.getRandomValues(new Uint8Array(n));
		const s = b64url(b.buffer as ArrayBuffer);
		expect(s).toBe(old(b));
		expect(unb64url(s)).toEqual(b);
	}
	expect(b64url(new Uint8Array([251, 255, 191]).buffer as ArrayBuffer)).toBe("-_-_");
	expect(unb64url("not base64!")).toBeNull();
});
