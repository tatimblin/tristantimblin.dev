import { describe, expect, test } from "bun:test";
import { opening } from "./ask";
import { boxText, type BoxData } from "../widgets/box";
import { checkEvent, decodeEvents, encodeEvent, ids, parseEvent, widgetData, type AskEvent } from "./events";

/** A stream that sends these chunks, as a body would arrive. */
const body = (...chunks: string[]) =>
	new ReadableStream<Uint8Array>({
		start(c) {
			const enc = new TextEncoder();
			for (const s of chunks) c.enqueue(enc.encode(s));
			c.close();
		},
	});
const decode = async (...chunks: string[]) => {
	const out: AskEvent[] = [];
	for await (const e of decodeEvents(body(...chunks))) out.push(e);
	return out;
};

const BOX: BoxData = { name: "biking", title: "bay wheels · lifetime", value: "552.3 mi", caption: "125 rides" };

/** One of every event type, as the core could send it. */
const EVERY: AskEvent[] = [
	{ type: "start", v: 2, id: "m1" },
	{ type: "text", id: "t1", delta: "Hello." },
	{ type: "tool", id: "c1", name: "rides", args: { month: "2026-11", limit: 3, all: false }, state: "running", label: "checking rides" },
	{ type: "widget", id: "w1", tool: "c1", kind: "box", v: 1, status: "loading", text: "loading rides" },
	{
		type: "widget",
		id: "w1",
		tool: "c1",
		kind: "box",
		v: 1,
		status: "ready",
		data: BOX,
		text: boxText(BOX),
		actions: [{ label: "last month", action: { type: "ask", prompt: "how much did you ride last month?" } }],
	},
	{ type: "widget-patch", id: "w1", patch: [{ op: "replace", path: "/data/value", value: "553 mi" }] },
	{ type: "heading", id: "h1", runs: [{ text: "I know " }, { text: "my rides", action: { type: "ask", prompt: "rides?" } }] },
	{ type: "doodle", id: "d1", target: "w1", sticker: "wheel" },
	{ type: "suggest", id: "s1", items: [{ id: "site", label: "the site", action: { type: "open", href: "https://tristantimblin.dev/" } }] },
	{ type: "compose", id: "k1", arrangement: "compare", widgets: ["w1", "w2"], caption: "October and November" },
	{ type: "limit", reason: "rate", text: "Slow down." },
	{ type: "error", id: "w1", text: "That broke." },
	{ type: "error", text: "Something broke." },
	{ type: "done" },
];

describe("schemas", () => {
	test("every event type round-trips through encode and decode", async () => {
		const wire = EVERY.map(encodeEvent).join("");
		expect(wire.split("\n").filter(Boolean)).toHaveLength(EVERY.length);
		expect(await decode(wire)).toEqual(EVERY);
	});
	test("the core's events round-trip", async () => {
		const ev: AskEvent[] = [];
		for await (const e of opening()) ev.push(e);
		expect(await decode(ev.map(encodeEvent).join(""))).toEqual(ev);
	});
	test("every event but done, limit and error has an id", () => {
		for (const e of EVERY) {
			const r = { ...e } as Record<string, unknown>;
			delete r.id;
			const optional = e.type === "done" || e.type === "limit" || e.type === "error";
			expect([e.type, parseEvent(r) !== null]).toEqual([e.type, optional]);
		}
	});
	test("a widget's text is required", () => {
		const { text: _, ...noText } = EVERY[4] as Extract<AskEvent, { type: "widget" }>;
		expect(parseEvent(noText)).toBeNull();
	});
	test("open actions take absolute https links only", () => {
		const open = (href: string) =>
			parseEvent({ type: "heading", id: "h1", runs: [{ text: "x", action: { type: "open", href } }] }) !== null;
		expect(open("https://tristantimblin.dev/txt")).toBe(true);
		for (const href of ["http://tristantimblin.dev", "javascript:alert(1)", "/txt", "https://"]) expect(open(href)).toBe(false);
	});
	test("start is protocol 2", () => {
		expect(parseEvent({ type: "start", v: 1, id: "m1" })).toBeNull();
	});
});

describe("decodeEvents", () => {
	test("lines split across chunks, and a last line without a newline", async () => {
		const wire = EVERY.slice(0, 3).map(encodeEvent).join("");
		const at = Math.floor(wire.length / 2);
		expect(await decode(wire.slice(0, at), wire.slice(at, -1))).toEqual(EVERY.slice(0, 3));
	});
	test("skips lines that aren't JSON, have an unknown type, or don't fit, and keeps the rest", async () => {
		const ev = await decode(
			encodeEvent({ type: "start", v: 2, id: "m1" }),
			"not json\n",
			'{"type":"reasoning","id":"r1","delta":"hmm"}\n',
			'{"type":"text","id":"t1"}\n',
			"[]\n",
			"\n",
			encodeEvent({ type: "text", id: "t1", delta: "Hi." }),
			'{"type":"done"}',
		);
		expect(ev).toEqual([{ type: "start", v: 2, id: "m1" }, { type: "text", id: "t1", delta: "Hi." }, { type: "done" }]);
	});
	test("fields a newer server adds are dropped, not fatal", async () => {
		expect(await decode('{"type":"text","id":"t1","delta":"Hi.","lang":"en"}\n')).toEqual([{ type: "text", id: "t1", delta: "Hi." }]);
	});
});

describe("checkEvent, the server's side", () => {
	test("throws on a bad event: it's the core's bug", () => {
		expect(() => checkEvent({ type: "text", id: "", delta: "x" })).toThrow();
		expect(() => checkEvent({ type: "nope" } as unknown as AskEvent)).toThrow();
	});
	test("a widget's data must fit its kind, and its kind must be known", () => {
		const w = EVERY[4] as Extract<AskEvent, { type: "widget" }>;
		expect(checkEvent(w)).toEqual(w);
		expect(() => checkEvent({ ...w, data: { title: "no value" } })).toThrow();
		expect(() => checkEvent({ ...w, data: { ...BOX, href: "http://x.y" } })).toThrow();
		expect(() => checkEvent({ ...w, kind: "sparkline" })).toThrow();
		expect(() => checkEvent({ ...w, data: undefined })).toThrow();
		// Loading needs no data yet.
		expect(checkEvent({ ...w, status: "loading", data: undefined }).type).toBe("widget");
	});
	test("encodeEvent checks first", () => {
		expect(() => encodeEvent({ type: "doodle", id: "d1", target: "w1", sticker: "Wheel!" })).toThrow();
	});
});

test("widgetData reads a known kind's data, or null", () => {
	const w = EVERY[4] as Extract<AskEvent, { type: "widget" }>;
	expect(widgetData<BoxData>(w)).toEqual(BOX);
	expect(widgetData({ ...w, data: { nope: 1 } })).toBeNull();
	expect(widgetData({ ...w, kind: "media" })).toBeNull();
	expect(widgetData({ ...w, v: 2 })).toBeNull();
});

test("boxText", () => {
	expect(boxText(BOX)).toBe("bay wheels · lifetime: 552.3 mi (125 rides)");
	expect(boxText({ ...BOX, caption: undefined, items: [{ label: "Dec 9", value: "1.2 mi" }, { label: "Dec 10", value: "·" }] })).toBe(
		"bay wheels · lifetime: 552.3 mi. Dec 9: 1.2 mi, Dec 10: ·",
	);
});

test("ids count per prefix, per stream", () => {
	const a = ids();
	expect([a("w"), a("t"), a("w"), a("c")]).toEqual(["w1", "t1", "w2", "c1"]);
	expect(ids()("w")).toBe("w1");
});
