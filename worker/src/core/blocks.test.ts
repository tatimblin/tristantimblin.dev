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
	test("widget: a repeated id replaces it, loading → ready", () => {
		const w = { type: "widget", id: "w1", kind: "box", v: 1, text: "rides" } as const;
		expect(ops({ ...w, status: "loading" }, { ...w, status: "ready", data: {} })).toEqual(["add", "replace"]);
	});
	test("suggest, heading, doodle and compose replace too", () => {
		const s: AskEvent = { type: "suggest", id: "s1", items: [] };
		const h: AskEvent = { type: "heading", id: "h1", runs: [{ text: "x" }] };
		const d: AskEvent = { type: "doodle", id: "d1", target: "w1", sticker: "wheel" };
		const k: AskEvent = { type: "compose", id: "k1", arrangement: "row", widgets: ["w1"] };
		expect(ops(s, s, h, h, d, d, k, k)).toEqual(["add", "replace", "add", "replace", "add", "replace", "add", "replace"]);
	});
	test("an id belongs to the type that used it first", () => {
		expect(ops({ type: "text", id: "x1", delta: "a" }, { type: "heading", id: "x1", runs: [{ text: "b" }] })).toEqual(["add", "skip"]);
	});
	test("events with no id of their own always add; an error's id names what broke", () => {
		const w = { type: "widget", id: "w1", kind: "box", v: 1, status: "loading", text: "" } as const;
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
	test("start and widget-patch draw nothing (patches are reserved)", () => {
		expect(ops({ type: "start", v: 2, id: "m1" }, { type: "widget-patch", id: "w1", patch: [] })).toEqual(["skip", "skip"]);
	});
});
