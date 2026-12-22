import { describe, expect, test } from "bun:test";
import { DEFAULT_VIEW, parseSessionId, SESSION_TTL_MS, SessionId, type SessionMessage } from "@whois/chat-protocol/session";
import { PRESETS } from "@whois/chat-protocol/theme";
import type { AskEvent } from "@whois/chat-protocol/events";
import { alive, changed, compact, fresh, KEPT_TURNS, LOCK_MS, MAX_SOCKETS, MAX_TURN_BYTES, newSessionId } from "./core";
import { requestSession } from "./port";
import { memorySessions } from "../../test-support/memory-session";

describe("session rules", () => {
	test("a new session has no theme of its own and lives a day", () => {
		expect(fresh(1000)).toEqual({ view: DEFAULT_VIEW, expiresAt: 1000 + SESSION_TTL_MS });
		expect(DEFAULT_VIEW).toEqual({});
	});
	test("expired is gone", () => {
		const r = fresh(0);
		expect(alive(r, SESSION_TTL_MS - 1)).toBe(r);
		expect(alive(r, SESSION_TTL_MS)).toBeNull();
		expect(alive(undefined, 0)).toBeNull();
	});
	test("a change merges, is checked, and pushes the expiry a full day from now", () => {
		const r = changed(fresh(0), { theme: PRESETS.night }, 5000);
		expect(r).toEqual({ view: { theme: PRESETS.night }, expiresAt: 5000 + SESSION_TTL_MS });
		expect(() => changed(r, { theme: { paper: "red" } }, 6000)).toThrow();
		expect(() => changed(r, { theme: { name: "<b>" } }, 6000)).toThrow();
		expect(changed(null, { theme: PRESETS.sky }, 0).view.theme).toEqual(PRESETS.sky);
	});
	test("the prompt alone on a session with no theme is kept beside it, never as paper; a palette after takes it", () => {
		const p = changed(null, { theme: { prompt: "rainbow" } }, 0);
		expect(p.view).toEqual({ prompt: "rainbow" });
		const { prompt: _, ...night } = PRESETS.night;
		expect(changed(p, { theme: night }, 1).view).toEqual({ theme: { ...PRESETS.night, prompt: "rainbow" } });
		expect(() => changed(null, { theme: { prompt: "neon" as never } }, 0)).toThrow();
	});
	test("a partial theme merges over the session's: the prompt alone keeps the colours, the colours alone keep the prompt", () => {
		const a = changed(changed(null, { theme: PRESETS.night }, 0), { theme: { prompt: "rainbow" } }, 1);
		expect(a.view.theme).toEqual({ ...PRESETS.night, prompt: "rainbow" });
		expect(() => changed(a, { theme: { prompt: "neon" as never } }, 2)).toThrow();
		const { prompt: _, ...matcha } = PRESETS.matcha;
		expect(changed(a, { theme: matcha }, 3).view.theme).toEqual({ ...PRESETS.matcha, prompt: "rainbow" });
		expect(changed(null, {}, 0).view).toEqual(DEFAULT_VIEW);
	});
	test("a record an older Worker kept (a preset's name for a theme) is dropped, not migrated", () => {
		const old = { view: { theme: "night", prompt: { style: "rainbow" } }, expiresAt: SESSION_TTL_MS } as never;
		expect(alive(old, 0)).toBeNull();
	});
	test("ids are 128 random bits, base64url, and only ids pass", () => {
		const a = newSessionId();
		expect(SessionId.safeParse(a).success).toBe(true);
		expect(a).not.toBe(newSessionId());
		expect(parseSessionId(a)).toBe(a);
		expect(parseSessionId("../x")).toBeNull();
		expect(parseSessionId(42)).toBeNull();
	});
});

describe("compact: a turn's log as the page's reducer draws it", () => {
	test("a paragraph's deltas join, a tool line is replaced in place, an id of another type is dropped, errors stay", () => {
		const ev: AskEvent[] = [
			{ type: "tool", id: "c1", name: "rides", args: {}, state: "running" },
			{ type: "text", id: "t1", delta: "I rode ", by: "model" },
			{ type: "text", id: "t1", delta: "40 miles." },
			{ type: "tool", id: "c1", name: "rides", args: {}, state: "done" },
			{ type: "note", id: "t1", text: "not a paragraph" },
			{ type: "error", text: "one" },
			{ type: "error", text: "two" },
		];
		expect(compact([], ev)).toEqual([
			{ type: "tool", id: "c1", name: "rides", args: {}, state: "done" },
			{ type: "text", id: "t1", delta: "I rode 40 miles.", by: "model" },
			{ type: "error", text: "one" },
			{ type: "error", text: "two" },
		]);
	});
});

describe("compact: a removed card", () => {
	test("leaves the replay: the swap's card stays in its place, the default it removed goes", () => {
		const w = (id: string, text: string): AskEvent => ({ type: "widget", id, kind: "card", v: 1, status: "ready", data: {}, text });
		expect(compact([], [w("w1", "a"), w("w2", "b"), { type: "text", id: "t1", delta: "Hi." }, w("w1", "c"), { type: "remove", id: "w2" }, { type: "remove", id: "w9" }])).toEqual([
			w("w1", "c"),
			{ type: "text", id: "t1", delta: "Hi." },
		]);
	});
});

describe("SessionState: one turn at a time, kept and relayed", () => {
	/** Sessions in memory on a clock, with every message the pages hear. */
	const sessions = () => {
		const clock = { now: 1_000_000 };
		const heard: SessionMessage[] = [];
		const s = memorySessions({ now: () => clock.now }, (m) => heard.push(m));
		return { ...s, heard, clock };
	};

	test("begin starts the session and numbers the turn; finish keeps the state and lets the session go", async () => {
		const { ns, records, heard } = sessions();
		const id = newSessionId();
		const stub = ns.getByName(id);
		expect(await stub.begin("how far?", undefined, true)).toMatchObject({ n: 1, state: null, view: { view: {} } });
		expect(heard).toEqual([{ type: "turn", n: 1, q: "how far?", events: [], start: true }]);
		await stub.apply({ theme: PRESETS.night });
		expect((await stub.finish(1, { turn: 1 }))?.view.theme).toEqual(PRESETS.night);
		expect(heard.at(-1)).toEqual({ type: "turn", n: 1, q: "how far?", events: [], end: true });
		expect(records.get(id)).toMatchObject({ last: 1, state: { turn: 1 } });
		expect(records.get(id)).not.toHaveProperty("lock");
		expect(await stub.begin("and then?", undefined, true)).toMatchObject({ n: 2, state: { turn: 1 } });
		// Finished with no state: the conversation so far stays.
		await stub.finish(2);
		expect(records.get(id)?.state).toEqual({ turn: 1 });
	});
	test("a turn moves the expiry a full day on", async () => {
		const { ns, clock } = sessions();
		const id = newSessionId();
		await ns.getByName(id).begin("q", undefined, true);
		clock.now += 1000;
		expect((await ns.getByName(id).finish(1))!.expiresAt).toBe(clock.now + SESSION_TTL_MS);
	});
	test("busy while a turn holds it; the lock lapses at its deadline, and the dead turn ends cut", async () => {
		const { ns, records, turns, clock } = sessions();
		const id = newSessionId();
		await ns.getByName(id).begin("first", undefined, true);
		clock.now += LOCK_MS - 1;
		expect(await ns.getByName(id).begin("second", undefined, true)).toMatchObject({ busy: true });
		clock.now += 2;
		expect(await ns.getByName(id).begin("second", undefined, true)).toMatchObject({ n: 2 });
		expect(turns.get(id)!.get(1)).toMatchObject({ done: true, cut: true });
		// The dead turn's Worker finishing late changes nothing.
		await ns.getByName(id).finish(1, { stale: true });
		expect(records.get(id)?.state).toBeUndefined();
		expect(records.get(id)?.lock?.n).toBe(2);
	});
	test("relay keeps a turn's events compacted and tells the pages each batch; another turn's batch is ignored", async () => {
		const { ns, turns, heard } = sessions();
		const id = newSessionId();
		const stub = ns.getByName(id);
		await stub.begin("q", undefined, true);
		await stub.relay(1, [
			{ type: "text", id: "t1", delta: "a" },
			{ type: "text", id: "t1", delta: "b" },
		]);
		await stub.relay(1, [{ type: "text", id: "t1", delta: "c" }]);
		await stub.relay(7, [{ type: "text", id: "t9", delta: "x" }]);
		expect(turns.get(id)!.get(1)!.events).toEqual([{ type: "text", id: "t1", delta: "abc" }]);
		expect(heard.flatMap((m) => (m.type === "turn" && m.events.length ? [m.events.length] : []))).toEqual([2, 1]);
	});
	test("a turn's log is capped in bytes: past it the turn is cut, but still relayed", async () => {
		const { ns, turns, heard } = sessions();
		const id = newSessionId();
		const stub = ns.getByName(id);
		await stub.begin("q", undefined, true);
		const big = "x".repeat(MAX_TURN_BYTES / 4);
		for (let i = 0; i < 6; i++) await stub.relay(1, [{ type: "text", id: `t${i}`, delta: big }]);
		const t = turns.get(id)!.get(1)!;
		expect(t.cut).toBe(true);
		expect(JSON.stringify(t.events).length).toBeLessThanOrEqual(MAX_TURN_BYTES);
		expect(heard.filter((m) => m.type === "turn" && m.events.length)).toHaveLength(6);
		await stub.finish(1);
		expect((await stub.replay())!.turns![0]).toMatchObject({ done: true, cut: true });
	});
	test("the replay log keeps the newest KEPT_TURNS turns", async () => {
		const { ns, turns } = sessions();
		const id = newSessionId();
		const stub = ns.getByName(id);
		for (let n = 1; n <= KEPT_TURNS + 3; n++) {
			await stub.begin(`q${n}`, undefined, true);
			await stub.finish(n);
		}
		const kept = [...turns.get(id)!.keys()].sort((a, b) => a - b);
		expect(kept).toHaveLength(KEPT_TURNS);
		expect(kept[0]).toBe(4);
		expect((await stub.replay())!.turns!.map((t) => t.n)).toEqual(kept);
	});
	test("replay and hello: the view, then the turns (after `after`, whole, the one in flight too)", async () => {
		const { ns, state } = sessions();
		const id = newSessionId();
		const stub = ns.getByName(id);
		await stub.begin("one", undefined, true);
		await stub.relay(1, [{ type: "text", id: "t1", delta: "One." }]);
		await stub.finish(1);
		await stub.begin("two", undefined, true);
		await stub.relay(2, [{ type: "text", id: "t1", delta: "Tw" }]);
		expect((await stub.replay())!.turns).toEqual([
			{ n: 1, q: "one", events: [{ type: "text", id: "t1", delta: "One." }], done: true },
			{ n: 2, q: "two", events: [{ type: "text", id: "t1", delta: "Tw" }], done: false },
		]);
		const o = await state(id).open(0, 1);
		if (!("hello" in o)) throw new Error("refused");
		expect(o.hello.slice(1)).toMatchObject([{ type: "turn", n: 2, q: "two", events: [{ type: "text", id: "t1", delta: "Tw" }], start: true }]);
		const all = ((await state(id).open(0, 0)) as { hello: SessionMessage[] }).hello;
		expect(all.map((m) => m.type)).toEqual(["view", "turn", "turn"]);
		expect(all[1]).toMatchObject({ n: 1, start: true, end: true });
	});
	test("replay and hello: a widget kept as an old kind (stat@1) is sent as the card@1 it upgrades to, its text as it was", async () => {
		const { ns, state } = sessions();
		const id = newSessionId();
		const stub = ns.getByName(id);
		const stat = { name: "bike", title: "bay wheels · lifetime", display: "552.3", unit: "mi", items: [{ label: "rides", value: "125" }], caption: "12.3 mi in the last 7 days" };
		const old: AskEvent = { type: "widget", id: "w1", tool: "c1", kind: "stat", v: 1, status: "ready", data: stat, text: "bay wheels · lifetime: 552.3 mi (12.3 mi in the last 7 days). rides: 125" };
		const card = { ...old, kind: "card", v: 1, data: { name: "bike", title: "bay wheels · lifetime", parts: [{ type: "figure", display: "552.3", unit: "mi", stats: [{ label: "rides", value: "125" }], note: "12.3 mi in the last 7 days" }] } };
		await stub.begin("how far have you biked?", undefined, true);
		await stub.relay(1, [old, { type: "text", id: "t1", delta: "Far." }]);
		await stub.finish(1);
		expect((await stub.replay())!.turns![0]!.events).toEqual([card, { type: "text", id: "t1", delta: "Far." }]);
		const hello = ((await state(id).open(0, 0)) as { hello: SessionMessage[] }).hello;
		expect((hello[1] as { events: unknown[] }).events[0]).toEqual(card);
	});
	test("a named session that has expired, or never was, is gone: begin starts nothing there", async () => {
		const { ns, clock, records } = sessions();
		const id = newSessionId();
		expect(await ns.getByName(id).begin("first")).toEqual({ gone: true });
		expect(records.has(id)).toBe(false);
		await ns.getByName(id).begin("old", undefined, true);
		await ns.getByName(id).finish(1, { old: true });
		clock.now += SESSION_TTL_MS + 1;
		expect(await ns.getByName(id).replay()).toBeNull();
		expect(await ns.getByName(id).begin("new")).toEqual({ gone: true });
	});
	test("the asking page's tag is on its turn's messages and its replay", async () => {
		const { ns, heard } = sessions();
		const id = newSessionId();
		await ns.getByName(id).begin("q", "page-tag-1234", true);
		await ns.getByName(id).relay(1, [{ type: "text", id: "t1", delta: "a" }]);
		await ns.getByName(id).finish(1);
		expect(heard.every((m) => m.type === "turn" && m.from === "page-tag-1234")).toBe(true);
		expect((await ns.getByName(id).replay())!.turns![0]!.from).toBe("page-tag-1234");
	});
	test("finish keeps nothing in a session that has expired", async () => {
		const { ns, records, clock } = sessions();
		const id = newSessionId();
		await ns.getByName(id).begin("q", undefined, true);
		clock.now += SESSION_TTL_MS + 1;
		expect(await ns.getByName(id).finish(1, { turn: 1 })).toBeNull();
		expect(records.get(id)?.state).toBeUndefined();
	});
	test("sockets: the catch-up at once, then every message; at most MAX_SOCKETS; none for a session that's gone", async () => {
		const s = memorySessions();
		const id = newSessionId();
		await s.ns.getByName(id).begin("q", undefined, true);
		const got: unknown[] = [];
		const a = await s.attach(id, { send: (m) => got.push(JSON.parse(m)) });
		expect(a.status).toBe(101);
		expect(got.map((m) => (m as { type: string }).type)).toEqual(["view", "turn"]);
		await s.ns.getByName(id).relay(1, [{ type: "text", id: "t1", delta: "hi" }]);
		expect(got.at(-1)).toEqual({ type: "turn", n: 1, q: "q", events: [{ type: "text", id: "t1", delta: "hi" }] });
		for (let i = 1; i < MAX_SOCKETS; i++) expect((await s.attach(id, { send() {} })).status).toBe(101);
		expect((await s.attach(id, { send() {} })).status).toBe(429);
		expect((await s.attach(newSessionId(), { send() {} })).status).toBe(404);
	});
});

describe("requestSession", () => {
	test("the turn's id, number and expiry, and a port that changes the view", async () => {
		const { ns, records } = memorySessions();
		const id = newSessionId();
		const stub = ns.getByName(id);
		const begun = await stub.begin("theme matcha", undefined, true);
		if ("busy" in begun) throw new Error("busy");
		const s = requestSession(stub, id, begun);
		expect(s).toMatchObject({ id, turn: 1, expiresAt: begun.view.expiresAt });
		await s.open().apply({ theme: PRESETS.matcha });
		expect(records.get(id)?.view.theme).toEqual(PRESETS.matcha);
	});
});
