import { describe, expect, test } from "bun:test";
import { card, CARDS, list } from "../cards";
import { FIXTURES, VARIANTS } from "../cards/fixtures";
import { Frame, readFrame } from "./frame";
import { PARTS } from "./index";
import { UPGRADE, upgradeWidget } from "./upgrade";

const fixtures: Record<string, { full: unknown; minimal: unknown }> = FIXTURES;
const variants: Record<string, Record<string, unknown>> = VARIANTS;

test("UPGRADE covers every kind in CARDS but card@1, theme@2 and topics@1", () => {
	expect([...UPGRADE.keys()].sort()).toEqual([...CARDS.keys()].filter((k) => !["card@1", "theme@2", "topics@1"].includes(k)).sort());
});

describe("every fixture and variant of an upgraded kind is a frame", () => {
	for (const [key, upgrade] of UPGRADE) {
		const cases = { ...fixtures[key], ...variants[key] };
		for (const [name, data] of Object.entries(cases))
			test(`${key} ${name}`, () => {
				// As the page has it: parsed by its kind's schema first.
				const frame = upgrade(CARDS.get(key)!.schema.parse(data));
				expect(Frame.safeParse(frame).error?.issues ?? []).toEqual([]);
			});
	}
});

describe("every card@1 fixture and variant is a frame, its text pinned", () => {
	for (const [name, data] of Object.entries({ ...fixtures["card@1"], ...variants["card@1"] }))
		test(name, () => {
			const f = Frame.parse(data);
			expect(CARDS.get("card@1")!.text(f)).toMatchSnapshot();
		});
});

describe("each part's caps", () => {
	const ok = (type: keyof typeof PARTS, p: object) => PARTS[type].safeParse({ type, ...p }).success;
	const row = { title: "a" };
	const point = { x: "2026-12-01", y: 1 };
	const stat = { label: "rides", value: "3" };

	test("figure: a headline or stats, at most 4 stats", () => {
		expect(ok("figure", { display: "3" })).toBe(true);
		expect(ok("figure", { stats: [stat] })).toBe(true);
		expect(ok("figure", {})).toBe(false);
		expect(ok("figure", { stats: [] })).toBe(false);
		expect(ok("figure", { display: "3", stats: Array(5).fill(stat) })).toBe(false);
		expect(PARTS.figure.parse({ type: "figure", display: "3" }).exact).toBe(true);
	});

	test("rows: up to 20 (none is a month with no best day), at most 8 quoting a line, and a lead of 16 characters (a longer detail is cut, below)", () => {
		expect(ok("rows", { rows: Array(20).fill(row) })).toBe(true);
		expect(ok("rows", { rows: [] })).toBe(true);
		expect(ok("rows", { rows: Array(21).fill(row) })).toBe(false);
		expect(ok("rows", { rows: Array(8).fill({ ...row, line: "l" }) })).toBe(true);
		expect(ok("rows", { rows: Array(9).fill({ ...row, line: "l" }) })).toBe(false);
		expect(ok("rows", { rows: [{ ...row, lead: "x".repeat(16), detail: "x".repeat(80) }] })).toBe(true);
		expect(ok("rows", { rows: [{ ...row, lead: "x".repeat(17) }] })).toBe(false);
	});

	test("rows: a poster (2:3) or a cover (1:1), https; the dense or images form", () => {
		const media = (m: object) => ok("rows", { form: "images", rows: [{ ...row, media: { src: "https://image.tmdb.org/t/p/w185/x.jpg", ratio: 2 / 3, ...m } }] });
		expect(media({})).toBe(true);
		expect(media({ ratio: 1 })).toBe(true);
		expect(media({ ratio: 16 / 9 })).toBe(false);
		expect(media({ src: "http://image.tmdb.org/x.jpg" })).toBe(false);
		expect(ok("rows", { form: "dense", rows: [row] })).toBe(true);
		expect(ok("rows", { form: "grid", rows: [row] })).toBe(false);
	});

	test("chart: 1 to 6 series; ends label one", () => {
		const s = { label: "miles", points: [point] };
		expect(ok("chart", { series: Array(6).fill(s) })).toBe(true);
		expect(ok("chart", { series: [] })).toBe(false);
		expect(ok("chart", { series: Array(7).fill(s) })).toBe(false);
		expect(ok("chart", { series: [s], ends: ["a", "b"] })).toBe(true);
		expect(ok("chart", { series: [s, s], ends: ["a", "b"] })).toBe(false);
	});

	test("chart: a stack is bars, 2 to 4 series over the same months, none under zero", () => {
		const s = (y: number, x = "2026-12-01") => ({ label: "Rust", points: [{ x, y }] });
		const stack = (series: unknown[], more = {}) => ok("chart", { mode: "bars", stack: true, series, ...more });
		expect(stack([s(1), s(0)])).toBe(true);
		expect(stack([s(1)])).toBe(false);
		expect(stack([s(1), s(1), s(1), s(1), s(1)])).toBe(false);
		expect(stack([s(1), s(-1)])).toBe(false);
		expect(stack([s(1), s(1, "2026-11-01")])).toBe(false);
		expect(stack([s(1), s(1)], { mode: "line" })).toBe(false);
	});

	test("chart: a line or bars; a bar's mark a grid state, W or L", () => {
		const s = (mark?: string) => ({ label: "runs", points: [{ ...point, mark }] });
		expect(ok("chart", { mode: "line", series: [s()] })).toBe(true);
		expect(ok("chart", { mode: "bars", series: [s("W"), s("L"), s("miss"), s("today")] })).toBe(true);
		expect(ok("chart", { mode: "columns", series: [s()] })).toBe(false);
		expect(ok("chart", { mode: "bars", series: [s("X")] })).toBe(false);
	});

	test("rows: a row's bar, a share from 0 to 1", () => {
		expect(ok("rows", { rows: [{ ...row, bar: 0 }, { ...row, bar: 1 }] })).toBe(true);
		expect(ok("rows", { rows: [{ ...row, bar: 1.2 }] })).toBe(false);
		expect(ok("rows", { rows: [{ ...row, bar: -0.1 }] })).toBe(false);
	});

	test("grid: a cell a column, the weekdays by default", () => {
		const week = Array(7).fill({ state: "on" });
		expect(ok("grid", { rows: [{ label: "Dec 14", cells: week }] })).toBe(true);
		expect(ok("grid", { rows: [{ label: "Dec 14", cells: week.slice(1) }] })).toBe(false);
		expect(ok("grid", { columns: ["W"], rows: [{ label: "Fall", cells: [{ state: "on", mark: "W" }] }] })).toBe(true);
		expect(ok("grid", { rows: [] })).toBe(false);
	});

	test("body and track: their kinds' data, frame aside", () => {
		expect(ok("body", { groups: [{ group: "chest", level: 1 }] })).toBe(true);
		expect(ok("body", { groups: [{ group: "chest", level: 0.7 }] })).toBe(false);
		expect(ok("track", { track: "New Slang", playing: false })).toBe(true);
		expect(ok("track", { playing: false })).toBe(false);
	});

	test("a frame: a title and 1 to 4 parts", () => {
		const figure = { type: "figure", display: "3" };
		expect(Frame.safeParse({ title: "t", parts: [figure], caption: ["a", "b"] }).success).toBe(true);
		expect(Frame.safeParse({ title: "t", parts: [] }).success).toBe(false);
		expect(Frame.safeParse({ title: "t", parts: Array(5).fill(figure) }).success).toBe(false);
		expect(Frame.safeParse({ title: "", parts: [figure] }).success).toBe(false);
		expect(Frame.safeParse({ title: "t", parts: [{ type: "nope" }] }).success).toBe(false);
	});

	test("a part's label and source: words and a source's name", () => {
		expect(ok("figure", { display: "3", label: "total", source: "rides" })).toBe(true);
		expect(ok("figure", { display: "3", source: "Rides!" })).toBe(false);
	});
});

describe("readFrame: a client reads the parts it can", () => {
	const figure = { type: "figure", display: "3" };
	test("a part that doesn't fit is left out, the rest kept", () => {
		expect(readFrame({ title: "t", parts: [{ type: "figure" }, figure] })).toEqual({ title: "t", parts: [{ ...figure, exact: true }] });
		expect(readFrame({ title: "t", parts: [{ type: "nope" }, figure] })?.parts).toHaveLength(1);
	});
	test("null with no part left, or a frame that doesn't fit", () => {
		expect(readFrame({ title: "t", parts: [{ type: "nope" }] })).toBeNull();
		expect(readFrame({ title: "", parts: [figure] })).toBeNull();
		expect(readFrame({ title: "t", parts: Array(5).fill(figure) })).toBeNull();
	});
});

describe("bars, to a page from before them: fields it doesn't know, dropped, not refused", () => {
	// An older page's parts are these objects without mode, mark and bar:
	// a field it doesn't know is stripped (no part is a strictObject), so it
	// draws the bars as a line and a barred row plain. A field none knows
	// stands in for them here.
	const chart = { type: "chart", series: [{ label: "runs", points: [{ x: "2026-12-01", y: 3, later: "W" }] }], later: "bars" };
	const rows = { type: "rows", rows: [{ title: "01 The Shins", value: "612 plays", later: 1 }] };
	test("a field a part, a series' point or a row doesn't know is left out, the part kept", () => {
		expect(readFrame({ title: "t", parts: [chart, rows] })?.parts).toEqual([
			{ type: "chart", series: [{ label: "runs", points: [{ x: "2026-12-01", y: 3 }] }] },
			{ type: "rows", rows: [{ title: "01 The Shins", value: "612 plays" }] },
		]);
	});
	test("the words are the same with bars as with the line, with a row's bar as without", () => {
		for (const v of [VARIANTS["card@1"].ridesMonths, VARIANTS["card@1"].softballRuns, VARIANTS["card@1"].ridesMonthsBoth, VARIANTS["card@1"].topArtists]) {
			const plain = JSON.parse(JSON.stringify(v), (k, x) => (k === "mode" || k === "mark" || k === "bar" ? undefined : x));
			expect(CARDS.get("card@1")!.text(Frame.parse(v))).toBe(CARDS.get("card@1")!.text(Frame.parse(plain)));
		}
	});
});

describe("a row's detail past 80 characters is cut, not refused", () => {
	const long = `vs ${"The Longest Team Name ".repeat(4)}· semifinal · week 12`;
	const detailOf = (w: { data?: unknown }) => {
		const r = CARDS.get("card@1")!.schema.safeParse(w.data);
		expect(r.success).toBe(true);
		return (r.data as Frame).parts.flatMap((p) => (p.type === "rows" ? p.rows : []))[0]!.detail!;
	};
	test("a stored list@1 (no cap then), upgraded", () => {
		const d = detailOf(upgradeWidget(list.make({ title: "t", items: [{ label: "a", detail: long }] })));
		expect(d).toHaveLength(80);
		expect(d.endsWith("…")).toBe(true);
	});
	test("a card@1 a tool builds, and its text", () => {
		const w = card.make({ title: "softball · next game", parts: [{ type: "rows", rows: [{ title: "Tue 7pm", detail: long }] }] });
		expect(detailOf(w)).toBe(`${long.slice(0, 79).trimEnd()}…`);
		expect(w.text).toContain(detailOf(w));
	});
});
