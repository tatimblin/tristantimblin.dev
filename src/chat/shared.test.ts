import { expect, test } from "bun:test";
import type { AskEvent } from "@whois/chat-protocol/events";
import type { TurnMessage } from "@whois/chat-protocol/session";
import { backoff, IDLE_FALLBACK_MS, IDLE_MAX_MS, shared } from "./shared";
import type { Turn } from "./transcript";

/** A transcript that records each turn it starts and what's drawn in it. */
function fakeChat() {
	const made: { q: string; drawn: string[]; ended: boolean }[] = [];
	return {
		made,
		turn(q?: string): Turn {
			const t = { q: q ?? "", drawn: [] as string[], ended: false };
			made.push(t);
			return {
				answer: null as never,
				drawn: false,
				draw: async (e: AskEvent) => void t.drawn.push(e.type === "text" ? e.delta : e.type),
				note: () => {},
				reset: () => void (t.drawn = []),
				remove: () => {},
				end: () => ((t.ended = true), ""),
			};
		},
	};
}
const msg = (n: number, o: Partial<TurnMessage> = {}): TurnMessage => ({ type: "turn", n, q: `q${n}`, events: [{ type: "text", id: "t1", delta: `a${n}` }], start: true, end: true, ...o });
const settle = () => new Promise((r) => setTimeout(r, 0));

test("the page's own turns are skipped; others are drawn; after() is the newest whole run", async () => {
	const chat = fakeChat();
	const s = shared(chat, { changed() {} });
	s.mine(1, true);
	s.heard(msg(1));
	s.heard(msg(2));
	await settle();
	expect(chat.made.map((t) => t.q)).toEqual(["q2"]);
	expect(s.after()).toBe(2);
});

test("forget: after leaving a session, a new one's turn 2 is drawn, never skipped as the old one's own, and after() starts over", async () => {
	const chat = fakeChat();
	const s = shared(chat, { changed() {} });
	s.mine(1, true);
	s.mine(2, true);
	s.heard(msg(3));
	expect(s.after()).toBe(3);
	s.forget();
	expect(s.after()).toBe(0);
	s.heard(msg(2, { q: "theirs" }));
	await settle();
	expect(chat.made.map((t) => t.q)).toEqual(["q3", "theirs"]);
});

test("the session born again (an expired id asked in again): its turn 1 is a new turn, not the old one's catch-up", async () => {
	const chat = fakeChat();
	const s = shared(chat, { changed() {} });
	s.replay([{ n: 1, q: "old", events: [], done: true }], 100);
	s.heard(msg(1, { q: "new", born: 200 }));
	await settle();
	expect(chat.made.map((t) => t.q)).toEqual(["old", "new"]);
	// The same session, caught up again: drawn in place, not again.
	s.heard(msg(1, { q: "new", born: 200 }));
	await settle();
	expect(chat.made).toHaveLength(2);
});

test("the page's own turn lower than one it knows: the session started over, so the old numbers go", async () => {
	const chat = fakeChat();
	const s = shared(chat, { changed() {} });
	s.heard(msg(1));
	s.heard(msg(2));
	s.mine(1);
	expect(s.after()).toBe(0);
	s.heard(msg(1));
	s.heard(msg(2, { q: "after" }));
	await settle();
	expect(chat.made.map((t) => t.q)).toEqual(["q1", "q2", "after"]);
});

test("backoff: at least IDLE_FALLBACK_MS, doubling, capped", () => {
	expect(backoff(0)).toBe(IDLE_FALLBACK_MS);
	expect(backoff(1)).toBe(IDLE_FALLBACK_MS * 2);
	expect(backoff(10)).toBe(IDLE_MAX_MS);
});

test("idle: a second wait in a row with no turn known running isn't a quick retry; a turn's end ends it", async () => {
	const s = shared(fakeChat(), { changed() {} });
	const ctl = new AbortController();
	let done = false;
	const waiting = s.idle(ctl.signal, 1).then(() => (done = true));
	await new Promise((r) => setTimeout(r, 1000));
	expect(done).toBe(false);
	s.heard(msg(4, { start: true, end: false, events: [] }));
	s.heard(msg(4, { start: false, end: true, events: [] }));
	await waiting;
	expect(done).toBe(true);
});
