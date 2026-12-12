import { describe, expect, test } from "bun:test";
import stringWidth from "string-width";
import { checkEvent, type WidgetEvent } from "../core/events";
import { plain, truncate } from "./ansi";
import type { AnsiContext } from "./define";
import { box, list, stat, WIDGETS, widgetKind } from "./index";
import type { ListData } from "./list";
import type { StatData } from "./stat";

const LIFETIME: StatData = {
	name: "biking",
	title: "bay wheels · lifetime",
	value: "552.3",
	unit: "mi",
	items: [
		{ label: "rides", value: "125" },
		{ label: "average", value: "9.1 mph" },
	],
	caption: "12.3 mi in the last 7 days",
};
const SONG: StatData = {
	name: "music",
	title: "spotify · now playing",
	value: "New Slang",
	caption: "The Shins · Oh, Inverted World",
	href: "https://open.spotify.com/track/abc",
};
const WEEK: ListData = {
	name: "biking",
	title: "bay wheels · last 7 days",
	items: [
		{ label: "Dec 6", value: "·" },
		{ label: "Dec 7", value: "1.2 mi" },
		{ label: "Dec 8", value: "·" },
		{ label: "Dec 9", value: "4.0 mi", detail: "2 rides" },
		{ label: "Dec 10", value: "·" },
		{ label: "Dec 11", value: "7.1 mi", detail: "3 rides, the long way round the park" },
		{ label: "Dec 12", value: "·" },
	],
	caption: "12.3 mi in all",
};
const POSTS: ListData = {
	title: "recent posts",
	items: [
		{ label: "No honey, we have a dashboard at home", href: "https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/" },
		{ label: "A halftone for the hero", href: "https://tristantimblin.dev/txt/halftone/" },
	],
};
/** Long enough to need cutting at every width. */
const LONG: StatData = {
	title: "spotify · now playing, a title that goes on far past any box we would draw",
	value: "Supercalifragilisticexpialidocious (Extended Twelve-Inch Club Mix, 2026 Remaster) 日本語のタイトル 🚲",
	items: [
		{ label: "a label that is long", value: "and a value that is longer still, longer than the box" },
		{ label: "plays", value: "1,234" },
	],
	caption: "Somebody With A Very Long Name, Another Featured Artist · An Album Whose Name Also Runs On And On",
	href: "https://open.spotify.com/track/abc",
};

const WIDTHS = [40, 80, 120];
const CTXS: AnsiContext[] = [];
for (const width of WIDTHS)
	for (const color of ["none", "256"] as const)
		for (const unicode of [true, false]) CTXS.push({ width, color, unicode, osc8: color !== "none" });
const label = (c: AnsiContext) => `${c.width} cols, color ${c.color}, ${c.unicode ? "unicode" : "ascii"}${c.osc8 ? ", osc8" : ""}`;
/** Lines as a snapshot can show them: ESC as "\e". */
const show = (lines: string[]) => "\n" + lines.join("\n").replaceAll("\x1b", "\\e") + "\n";
/** A line's width as a reader sees it, measured with its codes removed. */
const seen = (line: string) => stringWidth(plain(line));

const CASES = { stat: { kind: stat, data: [LIFETIME, SONG, LONG] }, list: { kind: list, data: [WEEK, POSTS] } } as const;

for (const [name, { kind, data }] of Object.entries(CASES))
	describe(`${name}@1 ansi`, () => {
		for (const ctx of CTXS)
			test(label(ctx), () => {
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				const out = data.map((d) => show(kind.ansi(d as any, ctx)));
				expect(out.join("")).toMatchSnapshot();
			});
	});

describe("every line fits its width", () => {
	const all: [string, (ctx: AnsiContext) => string[]][] = [
		...[LIFETIME, SONG, LONG].map((d) => [`stat ${d.title}`, (c: AnsiContext) => stat.ansi(d, c)] as [string, (c: AnsiContext) => string[]]),
		...[WEEK, POSTS].map((d) => [`list ${d.title}`, (c: AnsiContext) => list.ansi(d, c)] as [string, (c: AnsiContext) => string[]]),
	];
	for (const [name, render] of all)
		test(name, () => {
			// Every narrow width (where the border comes and goes), then a spread.
			for (let width = 1; width <= 130; width += width < 24 ? 1 : 7)
				for (const color of ["none", "truecolor"] as const)
					for (const unicode of [true, false]) {
						const lines = render({ width, color, unicode, osc8: color !== "none" });
						expect(lines.length).toBeGreaterThan(0);
						const over = lines.filter((l) => seen(l) > width);
						expect(over).toEqual([]);
						// string-width ignores the codes itself, too.
						for (const l of lines) if (stringWidth(l) !== seen(l)) throw new Error(`codes counted in ${JSON.stringify(l)}`);
					}
		});
	test("a box's lines are all one width", () => {
		for (const width of WIDTHS) {
			const lines = stat.ansi(LIFETIME, { width, color: "256", unicode: true, osc8: true });
			expect(new Set(lines.map(seen)).size).toBe(1);
		}
	});
});

describe("ansi", () => {
	const ctx: AnsiContext = { width: 80, color: "none", unicode: true, osc8: false };
	test("pure: the same input gives the same lines", () => {
		expect(stat.ansi(LIFETIME, ctx)).toEqual(stat.ansi(LIFETIME, ctx));
		expect(list.ansi(WEEK, ctx)).toEqual(list.ansi(WEEK, ctx));
	});
	test("no colour, no escape codes at all", () => {
		for (const l of [...stat.ansi(SONG, ctx), ...list.ansi(POSTS, ctx)]) expect(l).not.toContain("\x1b");
	});
	test("colour: the headline bold, secondary text dim", () => {
		const lines = stat.ansi(LIFETIME, { ...ctx, color: "16" });
		expect(lines[1]).toContain("\x1b[1m552.3\x1b[0m");
		expect(lines.join("\n")).toContain("\x1b[2m12.3 mi in the last 7 days\x1b[0m");
	});
	test("links: OSC 8 when the terminal opens them, plain words when it doesn't", () => {
		const href = SONG.href!;
		expect(stat.ansi(SONG, { ...ctx, osc8: true })[1]).toContain(`\x1b]8;;${href}\x1b\\New Slang\x1b]8;;\x1b\\`);
		expect(stat.ansi(SONG, ctx).join("\n")).not.toContain(href);
		expect(list.ansi(POSTS, { ...ctx, osc8: true })[1]).toContain(`\x1b]8;;${POSTS.items[0]!.href}\x1b\\`);
	});
	test("a line that can't fit is cut with an ellipsis, not wrapped", () => {
		const lines = stat.ansi(LONG, { ...ctx, width: 40 });
		expect(lines).toHaveLength(6);
		expect(lines[1]).toMatch(/… +┆$/);
		const ascii = stat.ansi(LONG, { ...ctx, width: 40, unicode: false });
		expect(ascii[1]).toMatch(/\.\.\. +\|$/);
		expect(ascii.join("")).not.toMatch(/[╭╮╰╯┄┆…]/);
	});
	test("unicode off: an ASCII border", () => {
		const lines = list.ansi(WEEK, { ...ctx, unicode: false });
		expect(lines[0]).toStartWith("+- bay wheels");
		expect(lines.at(-1)).toMatch(/^\+-+\+$/);
		for (const l of lines.slice(1, -1)) expect(l).toMatch(/^\| .* \|$/);
	});
	test("a box is no wider than it needs, nor than the page's 64", () => {
		expect(seen(stat.ansi(SONG, { ...ctx, width: 120 })[0]!)).toBeLessThan(40);
		expect(seen(stat.ansi(LONG, { ...ctx, width: 120 })[0]!)).toBe(64);
	});
	test("too narrow for a border, the rows print bare", () => {
		expect(stat.ansi(SONG, { ...ctx, width: 6 })).toEqual(["spoti…", "New S…", "The S…"]);
	});
	test("data can't break a line or restyle the terminal", () => {
		const lines = stat.ansi({ title: "a\nb", value: "x\x1b[31my" }, ctx);
		expect(lines).toHaveLength(3);
		expect(lines.join("")).not.toContain("\x1b");
	});
	test("an empty list says so", () => {
		expect(list.ansi({ title: "commits", items: [] }, ctx)[1]).toContain("none");
	});
});

test("truncate cuts between graphemes, by cells", () => {
	expect(truncate("hello world", 8, true)).toBe("hello w…");
	expect(truncate("hello world", 8, false)).toBe("hello...");
	expect(truncate("日本語のタイトル", 7, true)).toBe("日本語…");
	expect(truncate("ab🚲cd", 4, true)).toBe("ab…");
	expect(truncate("short", 10, true)).toBe("short");
	expect(truncate("abc", 0, true)).toBe("");
});

describe("text", () => {
	test("stat: one plain line", () => {
		expect(stat.text(LIFETIME)).toBe("bay wheels · lifetime: 552.3 mi (12.3 mi in the last 7 days). rides: 125, average: 9.1 mph");
		expect(stat.text(SONG)).toBe("spotify · now playing: New Slang (The Shins · Oh, Inverted World)");
	});
	test("list: one plain line", () => {
		expect(list.text(WEEK)).toBe(
			"bay wheels · last 7 days: Dec 6: ·, Dec 7: 1.2 mi, Dec 8: ·, Dec 9: 4.0 mi (2 rides), Dec 10: ·, Dec 11: 7.1 mi (3 rides, the long way round the park), Dec 12: ·. 12.3 mi in all",
		);
		expect(list.text(POSTS)).toBe("recent posts: No honey, we have a dashboard at home, A halftone for the hero");
		expect(list.text({ title: "commits", items: [] })).toBe("commits: none");
	});
	test("make writes the text beside the data", () => {
		expect(stat.make(SONG)).toEqual({ kind: "stat", v: 1, data: SONG, text: stat.text(SONG) });
	});
});

describe("schemas", () => {
	test("stat rejects what it can't draw", () => {
		const ok = (d: unknown) => stat.schema.safeParse(d).success;
		expect(ok(LIFETIME)).toBe(true);
		expect(ok({ ...SONG, href: "http://open.spotify.com/x" })).toBe(false);
		expect(ok({ ...SONG, href: "javascript:alert(1)" })).toBe(false);
		expect(ok({ ...SONG, value: "" })).toBe(false);
		expect(ok({ title: "t" })).toBe(false);
		expect(ok({ ...SONG, name: "Music!" })).toBe(false);
		expect(ok({ ...LIFETIME, items: Array(5).fill({ label: "a", value: "b" }) })).toBe(false);
		expect(ok({ ...SONG, value: 5 })).toBe(false);
	});
	test("list rejects what it can't draw", () => {
		const ok = (d: unknown) => list.schema.safeParse(d).success;
		expect(ok(WEEK)).toBe(true);
		expect(ok({ title: "t", items: [] })).toBe(true);
		expect(ok({ title: "t" })).toBe(false);
		expect(ok({ title: "t", items: Array(21).fill({ label: "a" }) })).toBe(false);
		expect(ok({ title: "t", items: [{ value: "1" }] })).toBe(false);
		expect(ok({ title: "t", items: [{ label: "a", href: "http://x.y" }] })).toBe(false);
	});
});

describe("the registry", () => {
	test("every kind by kind@v, box kept", () => {
		expect([...WIDGETS.keys()]).toEqual(["box@1", "stat@1", "list@1"]);
		expect(widgetKind("stat", 1)).toBe(stat);
		expect(widgetKind("box", 1)).toBe(box);
		expect(widgetKind("stat", 2)).toBeUndefined();
	});
	test("checkEvent reads it: a stat or list must fit its schema", () => {
		const w: WidgetEvent = { type: "widget", id: "w1", status: "ready", ...stat.make(SONG) };
		expect(checkEvent(w)).toEqual(w);
		expect(() => checkEvent({ ...w, data: { ...SONG, value: "" } })).toThrow();
		const l: WidgetEvent = { type: "widget", id: "w2", status: "ready", ...list.make(WEEK) };
		expect(checkEvent(l)).toEqual(l);
		expect(() => checkEvent({ ...l, data: { title: "x" } })).toThrow();
	});
	test("box still draws", () => {
		const lines = box.ansi({ name: "biking", title: "bay wheels · lifetime", value: "552.3 mi", caption: "125 rides" }, { width: 40, color: "none", unicode: true, osc8: false });
		expect(lines).toEqual([
			"╭┄ bay wheels · lifetime ┄╮",
			"┆ 552.3 mi                ┆",
			"┆ 125 rides               ┆",
			"╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯",
		]);
	});
});
