import { describe, expect, test } from "bun:test";
import { blocks } from "./blocks";
import type { AskEvent } from "./events";

const ops = (...ev: AskEvent[]) => {
	const b = blocks();
	return ev.map((e) => b.apply(e).op);
};

describe("protocol v2's repeated ids", () => {
	test("text: a repeated id appends to the same paragraph", () => {
		const b = blocks();
		expect(b.apply({ type: "text", id: "t1", delta: "I rode " }).op).toBe("add");
		const c = b.apply({ type: "text", id: "t1", delta: "40 miles." });
		expect(c).toMatchObject({ op: "append", delta: "40 miles." });
		expect(b.text("t1")).toBe("I rode 40 miles.");
		expect(b.apply({ type: "text", id: "t2", delta: "New paragraph." }).op).toBe("add");
	});
	test("tool: the same id updates the same line, running → done", () => {
		const b = blocks();
		const run = { type: "tool", id: "c1", name: "rides", args: {} } as const;
		expect(b.apply({ ...run, state: "running" }).op).toBe("add");
		const c = b.apply({ ...run, state: "done" });
		expect(c).toMatchObject({ op: "replace", prev: { state: "running" }, event: { state: "done" } });
		expect(b.get("c1")).toMatchObject({ state: "done" });
	});
	test("widget: a repeated id replaces it", () => {
		const w = { type: "widget", id: "w1", kind: "stat", v: 1, text: "rides" } as const;
		expect(ops({ ...w, status: "ready", data: {} }, { ...w, status: "ready", data: {} })).toEqual(["add", "replace"]);
	});
	test("suggest and heading replace too", () => {
		const s: AskEvent = { type: "suggest", id: "s1", items: [] };
		const h: AskEvent = { type: "heading", id: "h1", runs: [{ text: "x" }] };
		expect(ops(s, s, h, h)).toEqual(["add", "replace", "add", "replace"]);
	});
	test("remove: takes a card off, frees its id, and skips an id with nothing drawn", () => {
		const b = blocks();
		const w = { type: "widget", id: "w2", kind: "card", v: 1, status: "ready", data: {}, text: "" } as const;
		b.apply(w);
		expect(b.apply({ type: "remove", id: "w2" })).toMatchObject({ op: "remove", prev: { id: "w2" } });
		expect(b.get("w2")).toBeUndefined();
		expect(b.apply({ type: "remove", id: "w2" }).op).toBe("skip");
		expect(b.apply(w).op).toBe("add");
	});
	test("an id belongs to the type that used it first", () => {
		expect(ops({ type: "text", id: "x1", delta: "a" }, { type: "heading", id: "x1", runs: [{ text: "b" }] })).toEqual(["add", "skip"]);
	});
	test("events with no id of their own always add; an error's id names what broke", () => {
		const w = { type: "widget", id: "w1", kind: "stat", v: 1, status: "ready", data: {}, text: "" } as const;
		expect(
			ops(
				w,
				{ type: "error", id: "w1", text: "broke" },
				{ type: "error", text: "broke" },
				{ type: "limit", reason: "rate", text: "slow" },
				{ type: "done" },
			),
		).toEqual(["add", "add", "add", "add", "add"]);
	});
	test("start draws nothing", () => {
		expect(ops({ type: "start", v: 2, id: "m1" })).toEqual(["skip"]);
	});
});
