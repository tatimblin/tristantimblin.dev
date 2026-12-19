import { expect, test } from "bun:test";
import type { AskEvent } from "@whois/chat-protocol/events";
import { drawAnswer, UNREACHABLE } from "./answer";

const TEXT: AskEvent = { type: "text", id: "t1", delta: "I rode 40 miles." };
const SESSION: AskEvent = { type: "session", id: "k1", session: "AAAAAAAAAAAAAAAAAAAAAA", expiresAt: 1, turn: 2 };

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
/** The events, then (if `fail`) a throw, as a broken request does. */
async function* events(es: AskEvent[], fail = false): AsyncGenerator<AskEvent> {
	for (const e of es) yield e;
	if (fail) throw new Error("offline");
}

test("draws the answer, showing `see` every event first", async () => {
	const { turn, log } = fakeTurn();
	const seen: string[] = [];
	expect(await drawAnswer(turn, events([{ type: "start", v: 2, id: "m1" }, SESSION, TEXT, { type: "done" }]), () => false, (e) => seen.push(e.type))).toBe("ok");
	expect(log).toEqual(["start", "session", "text", "done"]);
	expect(seen).toEqual(["start", "session", "text", "done"]);
});

test("a limit or an error: drawn, and not ok", async () => {
	expect(await drawAnswer(fakeTurn().turn, events([{ type: "limit", reason: "rate", text: "slow" }, { type: "done" }]), () => false)).toBe("failed");
});

test("busy: the session seen, nothing drawn", async () => {
	const { turn, log } = fakeTurn();
	const seen: string[] = [];
	const busy: AskEvent = { type: "busy", text: "someone else" };
	expect(await drawAnswer(turn, events([{ type: "start", v: 2, id: "m1" }, SESSION, busy, { type: "done" }]), () => false, (e) => seen.push(e.type))).toBe("busy");
	expect(seen).toEqual(["start", "session", "busy"]);
	expect(log).toEqual(["start", "session"]);
});

test("a request that fails before drawing says the server couldn't be reached", async () => {
	const { turn, log } = fakeTurn();
	expect(await drawAnswer(turn, events([], true), () => false)).toBe("failed");
	expect(log).toEqual(["reset", `error: ${UNREACHABLE}`]);
});

test("one that fails partway keeps what was drawn, with a note", async () => {
	const { turn, log } = fakeTurn();
	await drawAnswer(turn, events([TEXT], true), () => false);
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
	await drawAnswer(turn, stopping(), () => stopped);
	expect(log).toEqual(["text"]);
});
