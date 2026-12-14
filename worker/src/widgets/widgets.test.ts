import { describe, expect, test } from "bun:test";
import { checkEvent, type WidgetEvent } from "../core/events";
import { box, list, quote, quoteLine, stat, WIDGETS, widgetKind } from "./index";
import type { ListData } from "./list";
import type { QuoteData, QuoteLineData } from "./quote";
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
const QUOTES: QuoteData = {
	name: "posts",
	title: "Introducing sub-human: subagents, for humans",
	meta: "txt / 007 · Oct 2026",
	href: "https://tristantimblin.dev/txt/subhumans/",
	items: [
		{
			text: "sub-human doesn't add a workflow of its own. It runs as a Claude Code hooks module and adds a networking layer between sessions. …",
			cite: "How it's built",
			href: "https://tristantimblin.dev/txt/subhumans/#how-its-built",
		},
		{ text: "… Install the plugin from any Claude Code session.", cite: "Try it with a friend", href: "https://tristantimblin.dev/txt/subhumans/#try-it-with-a-friend" },
	],
};
/** One quote, no meta, no link, a word too long for any line. */
const BARE: QuoteData = { title: "a quote", items: [{ text: `Short words then ${"supercalifragilistic".repeat(4)} and more.` }] };

/** quote@2: one line of a post, from its title and date, linked. */
const LINE: QuoteLineData = {
	name: "posts",
	title: "txt / 001 · The workbench",
	text: "Hacked-together tools have a knack for enduring, and a dashboard nobody owns is the one everybody opens.",
	post: "No Honey, We Have a Dashboard at Home",
	date: "May 22, 2023",
	slug: "no-honey-we-have-a-dashboard-at-home",
	anchor: "the-workbench",
	href: "https://tristantimblin.dev/txt/no-honey-we-have-a-dashboard-at-home/#the-workbench",
};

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
	test("quote: one plain line, each quote with where it's from", () => {
		expect(quote.text(QUOTES)).toBe(
			"Introducing sub-human: subagents, for humans (txt / 007 · Oct 2026): “sub-human doesn't add a workflow of its own. It runs as a Claude Code hooks module and adds a networking layer between sessions. …” (How it's built); “… Install the plugin from any Claude Code session.” (Try it with a friend)",
		);
		expect(quote.text(BARE)).toStartWith("a quote: “Short words");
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
	test("quote@2: one plain line, the words, the post and date, the link", () => {
		expect(quoteLine.text(LINE)).toBe(`“${LINE.text}” — ${LINE.post}, ${LINE.date} (${LINE.href})`);
	});
	test("quote@2 rejects what it can't draw: a slug or anchor that isn't one, a link that isn't https", () => {
		const ok = (d: unknown) => quoteLine.schema.safeParse(d).success;
		expect(ok(LINE)).toBe(true);
		expect(ok({ ...LINE, slug: "../etc" })).toBe(false);
		expect(ok({ ...LINE, anchor: "a b" })).toBe(false);
		expect(ok({ ...LINE, href: "http://x.test/" })).toBe(false);
	});
	test("quote rejects what it can't draw", () => {
		const ok = (d: unknown) => quote.schema.safeParse(d).success;
		expect(ok(QUOTES)).toBe(true);
		expect(ok({ ...QUOTES, items: [] })).toBe(false);
		expect(ok({ ...QUOTES, items: Array(6).fill({ text: "a" }) })).toBe(false);
		expect(ok({ ...QUOTES, href: "http://x.y/" })).toBe(false);
		expect(ok({ title: "t", items: [{ text: "a", href: "javascript:alert(1)" }] })).toBe(false);
		expect(ok({ title: "t", items: [{ text: "" }] })).toBe(false);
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
		expect([...WIDGETS.keys()]).toEqual(["box@1", "stat@1", "list@1", "quote@1", "quote@2", "tally@1", "film@1"]);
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
});
