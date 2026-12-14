import { afterAll, beforeEach, expect, test } from "bun:test";
import type { SignedState } from "@whois/chat-protocol/transcript";
import { conversation, STATE_KEY } from "./conversation";

const STATE: SignedState = { v: 3, issuedAt: 1, cid: "abcdefghijklmnop", turns: 1, transcript: [], sig: "A".repeat(43) };

/** sessionStorage as a Map; `broken` makes every call throw (storage off). */
let store: Map<string, string>;
let broken = false;
beforeEach(() => {
	store = new Map();
	broken = false;
	const guard = () => {
		if (broken) throw new Error("storage off");
	};
	Object.assign(globalThis, {
		sessionStorage: {
			getItem: (k: string) => (guard(), store.get(k) ?? null),
			setItem: (k: string, v: string) => (guard(), store.set(k, v)),
			removeItem: (k: string) => (guard(), store.delete(k)),
		},
	});
});

afterAll(() => {
	delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
});

test("starts empty, keeps a state in memory and in the tab's storage, and drops it", () => {
	const talk = conversation();
	expect(talk.get()).toBeNull();
	talk.set(STATE);
	expect(talk.get()).toEqual(STATE);
	expect(JSON.parse(store.get(STATE_KEY)!)).toEqual(STATE);
	talk.set(null);
	expect(talk.get()).toBeNull();
	expect(store.has(STATE_KEY)).toBe(false);
});

test("a reload picks up the tab's state; a bad one is ignored", () => {
	store.set(STATE_KEY, JSON.stringify(STATE));
	expect(conversation().get()).toEqual(STATE);
	store.set(STATE_KEY, JSON.stringify({ ...STATE, sig: "short" }));
	expect(conversation().get()).toBeNull();
	store.set(STATE_KEY, "{not json");
	expect(conversation().get()).toBeNull();
});

test("with storage off, memory holds the state for the page", () => {
	broken = true;
	const talk = conversation();
	expect(talk.get()).toBeNull();
	talk.set(STATE);
	expect(talk.get()).toEqual(STATE);
});
