import { describe, expect, test } from "bun:test";
import type { AskEvent } from "@whois/chat-protocol/events";
import { relayed, RELAY_MAX, RELAY_MS } from "./relay";

/** A stand-in session: each relay call's batch, and the finish. */
function fakeSession() {
	const calls: { relay?: AskEvent[]; finish?: { n: number; state: unknown } }[] = [];
	return {
		calls,
		stub: {
			relay: async (_n: number, events: AskEvent[]) => void calls.push({ relay: events }),
			finish: async (n: number, state?: unknown) => (calls.push({ finish: { n, state } }), null),
		},
	};
}

const text = (i: number): AskEvent => ({ type: "text", id: "t1", delta: `${i} ` });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("relayed: a turn's answer, to its session in batches", () => {
	test("passes every event through but the state; relays what pages draw, in batches; finishes with the state", async () => {
		const { stub, calls } = fakeSession();
		async function* answer(): AsyncGenerator<AskEvent> {
			yield { type: "start", v: 2, id: "m1" };
			yield { type: "session", id: "k1", session: "AAAAAAAAAAAAAAAAAAAAAA", expiresAt: 1, turn: 3 };
			for (let i = 0; i < RELAY_MAX + 5; i++) yield text(i);
			yield { type: "state", id: "x1", state: { signed: true } as never };
			yield { type: "done" };
		}
		const out: AskEvent[] = [];
		for await (const e of relayed(answer(), stub, 3)) out.push(e);
		expect(out.map((e) => e.type)).not.toContain("state");
		expect(out).toHaveLength(RELAY_MAX + 8);
		// One full batch, then the rest at the end; then the finish, with the state.
		expect(calls.map((c) => (c.relay ? c.relay.length : "finish"))).toEqual([RELAY_MAX, 5, "finish"]);
		expect(calls.flatMap((c) => c.relay ?? []).every((e) => e.type === "text")).toBe(true);
		expect(calls.at(-1)!.finish).toEqual({ n: 3, state: { signed: true } });
	});
	test("a quiet moment sends what's waiting after RELAY_MS, not at the end", async () => {
		const { stub, calls } = fakeSession();
		async function* answer(): AsyncGenerator<AskEvent> {
			yield { type: "tool", id: "c1", name: "rides", args: {}, state: "running" };
			await sleep(RELAY_MS * 3);
			yield { type: "tool", id: "c1", name: "rides", args: {}, state: "done" };
		}
		const it = relayed(answer(), stub, 1);
		await it.next();
		await sleep(RELAY_MS * 2);
		expect(calls).toHaveLength(1);
		expect(calls[0]!.relay![0]).toMatchObject({ state: "running" });
		for await (const _ of it);
		expect(calls.map((c) => (c.relay ? c.relay.length : "finish"))).toEqual([1, 1, "finish"]);
	});
	test("the asker gone mid-answer: the turn still finishes, keeping the state it had (none)", async () => {
		const { stub, calls } = fakeSession();
		async function* answer(): AsyncGenerator<AskEvent> {
			yield text(1);
			yield text(2);
			await new Promise(() => {});
		}
		const it = relayed(answer(), stub, 2);
		await it.next();
		await it.return(undefined);
		expect(calls.map((c) => (c.relay ? c.relay.length : "finish"))).toEqual([1, "finish"]);
		expect(calls.at(-1)!.finish).toEqual({ n: 2, state: undefined });
	});
	test("a relay that fails is dropped: the answer goes on, and the turn still finishes", async () => {
		const calls: string[] = [];
		const stub = { relay: async () => void (calls.push("relay"), (() => { throw new Error("down"); })()), finish: async () => (calls.push("finish"), null) };
		async function* answer(): AsyncGenerator<AskEvent> {
			for (let i = 0; i < RELAY_MAX * 2; i++) yield text(i);
		}
		let n = 0;
		for await (const _ of relayed(answer(), stub, 1)) n++;
		expect(n).toBe(RELAY_MAX * 2);
		expect(calls).toEqual(["relay", "relay", "finish"]);
	});
});
