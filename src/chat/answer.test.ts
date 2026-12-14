import { expect, test } from "bun:test";
import type { AskEvent } from "@whois/chat-protocol/events";
import type { SignedState } from "@whois/chat-protocol/transcript";
import { drawAnswer, UNREACHABLE } from "./answer";
import type { Conversation } from "./conversation";

const STATE = { v: 3, issuedAt: 1, cid: "abcdefghijklmnop", turns: 1, transcript: [], sig: "A".repeat(43) } as SignedState;
const TEXT: AskEvent = { type: "text", id: "t1", delta: "I rode 40 miles." };

/** A turn that records what it was asked to do. */
function fakeTurn() {
	const log: string[] = [];
	const turn = {
		drawn: false,
		async draw(e: AskEvent) {
			turn.drawn = true;
			log.push(e.type === "error" ? `error: ${e.text}` : e.type);
		},
		note: (t: string) => void log.push(`note: ${t}`),
		reset() {
			turn.drawn = false;
			log.push("reset");
		},
	};
	return { turn, log };
}
function fakeTalk(start: SignedState | null = null): Conversation & { value: SignedState | null } {
	const t = {
		value: start,
		get: () => t.value,
		set: (s: SignedState | null) => void (t.value = s),
	};
	return t;
}
/** The events, then (if `fail`) a throw, as a broken request does. */
async function* events(es: AskEvent[], fail = false): AsyncGenerator<AskEvent> {
	for (const e of es) yield e;
	if (fail) throw new Error("offline");
}

test("draws the answer and keeps its state, never drawing the state", async () => {
	const { turn, log } = fakeTurn();
	const talk = fakeTalk();
	await drawAnswer(turn, events([{ type: "start", v: 2, id: "m1" }, TEXT, { type: "state", id: "x1", state: STATE }, { type: "done" }]), talk, () => false);
	expect(log).toEqual(["start", "text", "done"]);
	expect(talk.value).toEqual(STATE);
});

test("an answer that ends with no state drops the conversation", async () => {
	const talk = fakeTalk(STATE);
	await drawAnswer(fakeTurn().turn, events([TEXT, { type: "done" }]), talk, () => false);
	expect(talk.value).toBeNull();
});

test("a request that fails before drawing says the server couldn't be reached", async () => {
	const { turn, log } = fakeTurn();
	const talk = fakeTalk(STATE);
	await drawAnswer(turn, events([], true), talk, () => false);
	expect(log).toEqual(["reset", `error: ${UNREACHABLE}`]);
	// The conversation is kept for the next try.
	expect(talk.value).toEqual(STATE);
});

test("one that fails partway keeps what was drawn, with a note", async () => {
	const { turn, log } = fakeTurn();
	await drawAnswer(turn, events([TEXT], true), fakeTalk(), () => false);
	expect(log).toEqual(["text", "note: (the answer broke off)"]);
});

test("once the page is torn down, nothing more is drawn", async () => {
	const { turn, log } = fakeTurn();
	let stopped = false;
	async function* stopping(): AsyncGenerator<AskEvent> {
		yield TEXT;
		stopped = true;
		yield TEXT;
		throw new Error("aborted");
	}
	await drawAnswer(turn, stopping(), fakeTalk(), () => stopped);
	expect(log).toEqual(["text"]);
});
