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
		const w = { type: "widget", id: "w1", kind: "stat", v: 1, text: "rides" } as const;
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
		const w = { type: "widget", id: "w1", kind: "stat", v: 1, status: "loading", text: "" } as const;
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
	test("start draws nothing, nor does a patch for no widget", () => {
		expect(ops({ type: "start", v: 2, id: "m1" }, { type: "widget-patch", id: "w1", patch: [] })).toEqual(["skip", "skip"]);
	});
	test("widget-patch replaces its widget: data patched, text rewritten", () => {
		const b = blocks();
		const data = { name: "music", title: "spotify · now playing", value: "New Slang" };
		const w = { type: "widget", id: "w1", kind: "stat", v: 1, status: "ready", data, text: "old" } as const;
		b.apply(w);
		const c = b.apply({ type: "widget-patch", id: "w1", patch: [{ op: "replace", path: "/value", value: "Caring Is Creepy" }] });
		expect(c).toMatchObject({ op: "replace", prev: { data: { value: "New Slang" } }, event: { type: "widget", id: "w1", data: { value: "Caring Is Creepy" } } });
		expect(c.op === "replace" && c.event.type === "widget" && c.event.text).toBe("spotify · now playing: Caring Is Creepy");
		expect(data.value).toBe("New Slang");
		// Patches stack on the patched data.
		b.apply({ type: "widget-patch", id: "w1", patch: [{ op: "add", path: "/unit", value: "♪" }] });
		expect(b.get("w1")).toMatchObject({ data: { value: "Caring Is Creepy", unit: "♪" } });
	});
	test("a patch that doesn't apply, or breaks the kind's shape, is skipped", () => {
		const b = blocks();
		b.apply({ type: "widget", id: "w1", kind: "stat", v: 1, status: "ready", data: { title: "t", value: "v" }, text: "t: v" });
		expect(b.apply({ type: "widget-patch", id: "w1", patch: [{ op: "replace", path: "/nope", value: 1 }] }).op).toBe("skip");
		expect(b.apply({ type: "widget-patch", id: "w1", patch: [{ op: "remove", path: "/value" }] }).op).toBe("skip");
		expect(b.apply({ type: "widget-patch", id: "w1", patch: [{ op: "test", path: "/value", value: "x" }] }).op).toBe("skip");
		expect(b.get("w1")).toMatchObject({ data: { value: "v" } });
		b.apply({ type: "text", id: "t1", delta: "a" });
		expect(b.apply({ type: "widget-patch", id: "t1", patch: [] }).op).toBe("skip");
	});
});
