import { expect, test } from "bun:test";
import type { AskEvent } from "@whois/chat-protocol/events";
import type { TurnMessage } from "@whois/chat-protocol/session";
import { IDLE_FALLBACK_MS, IDLE_MIN_MS, shared } from "./shared";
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
const ME = "my-page-tag-0001";
const msg = (n: number, o: Partial<TurnMessage> = {}): TurnMessage => ({ type: "turn", n, q: `q${n}`, events: [{ type: "text", id: "t1", delta: `a${n}` }], start: true, end: true, ...o });
const settle = () => new Promise((r) => setTimeout(r, 0));

test("a turn this page asked (its tag) is never drawn again, live, caught up or replayed; another page's is", async () => {
	const chat = fakeChat();
	const s = shared(chat, { changed() {}, asker: ME });
	s.heard(msg(1, { from: ME, end: false, events: [] }));
	s.heard(msg(1, { from: ME, start: false }));
	s.heard(msg(1, { from: ME }));
	s.replay([{ n: 1, q: "q1", events: [], done: true, from: ME }]);
	s.heard(msg(2, { from: "someone-else-01" }));
	s.replay([{ n: 3, q: "q3", events: [], done: true }]);
	await settle();
	expect(chat.made.map((t) => t.q)).toEqual(["q2", "q3"]);
	expect(s.after()).toBe(3);
});

test("a turn caught up again is drawn again in place, not twice", async () => {
	const chat = fakeChat();
	const s = shared(chat, { changed() {}, asker: ME });
	s.heard(msg(1, { end: false }));
	s.heard(msg(1));
	await settle();
	expect(chat.made).toHaveLength(1);
	expect(chat.made[0]!.drawn).toEqual(["a1"]);
});

test("forget: after leaving a session, a new one's turn numbers start over", async () => {
	const chat = fakeChat();
	const s = shared(chat, { changed() {}, asker: ME });
	s.heard(msg(1));
	s.heard(msg(2));
	expect(s.after()).toBe(2);
	s.forget();
	expect(s.after()).toBe(0);
	s.heard(msg(1, { q: "new one" }));
	await settle();
	expect(chat.made.map((t) => t.q)).toEqual(["q1", "q2", "new one"]);
});

test("idle: the least wait the first time, the longer one after (or while a turn is known running); a turn's end ends it", async () => {
	expect(IDLE_MIN_MS).toBeLessThan(IDLE_FALLBACK_MS);
	const s = shared(fakeChat(), { changed() {}, asker: ME });
	const ctl = new AbortController();
	const t0 = performance.now();
	await s.idle(ctl.signal);
	expect(performance.now() - t0).toBeGreaterThanOrEqual(IDLE_MIN_MS - 5);
	expect(performance.now() - t0).toBeLessThan(IDLE_FALLBACK_MS);
	let done = false;
	const again = s.idle(ctl.signal, true).then(() => (done = true));
	await new Promise((r) => setTimeout(r, IDLE_MIN_MS + 250));
	expect(done).toBe(false);
	s.heard(msg(4, { end: false, events: [] }));
	expect(s.running()).toBe(true);
	s.heard(msg(4, { start: false, events: [] }));
	await again;
	expect(done).toBe(true);
});
