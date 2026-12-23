import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CARDS } from "@whois/chat-protocol/cards";
import { FIXTURES, VARIANTS } from "@whois/chat-protocol/cards/fixtures";
import { parseEvent, type WidgetEvent } from "@whois/chat-protocol/events";
import { upgradeWidget } from "@whois/chat-protocol/parts/upgrade";
import { parseSessionMessage } from "@whois/chat-protocol/session";
import { readMoments } from "../live-moments";
import { DRAWN_KINDS } from "../card-layer";
import { DRAWN, renderWidget } from "./index";
import { areaEdge } from "./spark";

/* Just enough of a document for the DS twins (h.ts): elements with
   attributes, a dataset, a classList and children, and text as strings. */
class FakeElement {
	attrs = new Map<string, string>();
	dataset: Record<string, string> = {};
	children: (FakeElement | string)[] = [];
	classList = { add: (c: string) => this.setAttribute("class", `${this.attrs.get("class") ?? ""} ${c}`.trim()) };
	constructor(public tagName: string) {}
	setAttribute(n: string, v: string) {
		this.attrs.set(n, v);
	}
	getAttribute(n: string) {
		return this.attrs.get(n) ?? null;
	}
	set className(v: string) {
		this.setAttribute("class", v);
	}
	get id() {
		return this.attrs.get("id") ?? "";
	}
	set id(v: string) {
		this.setAttribute("id", v);
	}
	set textContent(v: string) {
		this.children = [v];
	}
	get textContent(): string {
		return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join("");
	}
	get firstElementChild() {
		return this.children.find((c) => c instanceof FakeElement) ?? null;
	}
	listeners: Record<string, ((e: unknown) => void)[]> = {};
	addEventListener(type: string, fn: (e: unknown) => void) {
		(this.listeners[type] ??= []).push(fn);
	}
	append(...cs: (FakeElement | string)[]) {
		this.children.push(...cs);
	}
	replaceChildren(...cs: (FakeElement | string)[]) {
		this.children = cs;
	}
	/** Every element under this one, itself first. */
	all(): FakeElement[] {
		return [this, ...this.children.flatMap((c) => (c instanceof FakeElement ? c.all() : []))];
	}
}

beforeAll(() => {
	// SVG (./spark.ts) the same, its namespace aside.
	Object.assign(globalThis, { document: { createElement: (tag: string) => new FakeElement(tag), createElementNS: (_: string, tag: string) => new FakeElement(tag) } });
});
// Other files' code (prism) checks for a document: leave none behind.
afterAll(() => {
	delete (globalThis as { document?: unknown }).document;
});

const fixtures: Record<string, { full: unknown; minimal: unknown }> = FIXTURES;
/** A widget of `key` as the page is sent it: an old kind's upgraded to
 *  card@1, as the Worker sends a kept one; its text its own. */
const sent = (key: string, data: unknown): WidgetEvent => upgradeWidget(raw(key, data));
/** A widget of `key` as it was made. */
const raw = (key: string, data: unknown): WidgetEvent => {
	const [kind, v] = key.split("@");
	return { type: "widget", id: "w1", kind: kind!, v: Number(v), status: "ready", data, text: CARDS.get(key)!.text(data as never) };
};

test("the page draws card@1, theme@2 and topics@1 alone, each read by its kind's schema", () => {
	expect([...DRAWN.keys()].sort()).toEqual(["card@1", "theme@2", "topics@1"]);
	// The kinds that wait for this layer, known before it's in.
	expect([...DRAWN_KINDS].sort()).toEqual([...DRAWN.keys()].sort());
	for (const [key, d] of DRAWN) expect(d.schema, key).toBe(CARDS.get(key)!.schema);
	expect(DRAWN.get("card@1")!.read).toBe(CARDS.get("card@1")!.read);
});

for (const key of CARDS.keys())
	describe(key, () => {
		for (const which of ["full", "minimal"] as const)
			test(`${which} fixture renders as ${DRAWN.has(key) ? "its card" : "the card@1 it upgrades to"}, with the DOM contract`, () => {
				const data = fixtures[key]![which] as { name?: string };
				const slot = renderWidget(sent(key, data)) as unknown as FakeElement;
				const card = slot.firstElementChild as FakeElement;
				expect(slot.getAttribute("class")).toBe("chat-slot");
				// Every card is a figure but the topics tree, terminal output with no box.
				expect(card.tagName).toBe(key === "topics@1" ? "div" : "figure");
				expect(card.dataset.kind).toBe(DRAWN.has(key) ? key : "card@1");
				expect(card.dataset.name).toBe(data.name as string);
			});
	});

describe("card@1 rows in the images form", () => {
	const draw = (d: unknown) => (renderWidget(sent("card@1", d)) as unknown as FakeElement).all();
	const media = (els: FakeElement[]) => els.filter((e) => (e.getAttribute("class") ?? "").includes("chat-rows__media"));

	test("a poster a row, 36px at 2:3 with its size set, decorative; an empty slot for a row with none", () => {
		const [a, b, empty] = media(draw(VARIANTS["card@1"].moviesList));
		expect([a!.tagName, b!.tagName, empty!.tagName]).toEqual(["img", "img", "span"]);
		expect(a!.getAttribute("src")).toBe(VARIANTS["card@1"].moviesList.parts[0]!.rows[0]!.media!.src);
		expect([a!.getAttribute("width"), a!.getAttribute("height"), a!.getAttribute("alt"), a!.getAttribute("loading")]).toEqual(["36", "54", "", "lazy"]);
		expect(empty!.getAttribute("aria-hidden")).toBe("true");
		expect(empty!.getAttribute("style")).toBe(a!.getAttribute("style"));
	});

	test("one row: its poster large (144px), the genre under the title, the day its reading, the title its IMDb link in a new tab", () => {
		const els = draw(VARIANTS["card@1"].film);
		const [img] = media(els);
		expect([img!.getAttribute("width"), img!.getAttribute("height"), img!.getAttribute("style")]).toEqual(["144", "216", "aspect-ratio: 144 / 216"]);
		const cell = (c: string) => els.find((e) => e.getAttribute("class") === c)!.textContent;
		expect([cell("chat-rows__detail"), cell("chat-rows__value is-lead")]).toEqual(["Science Fiction", "Dec 18, 2026"]);
		expect(els.find((e) => e.tagName === "time")!.getAttribute("datetime")).toBe("2026-12-18");
		expect(els.find((e) => e.tagName === "a")!.getAttribute("target")).toBe("_blank");
	});

	test("one row with no picture: no empty slot, drawn dense", () => {
		const els = (renderWidget(sent("film@1", FIXTURES["film@1"].minimal)) as unknown as FakeElement).all();
		expect(media(els)).toEqual([]);
		expect(els.find((e) => e.tagName === "ol")!.getAttribute("class")).toStartWith("chat-rows ds-list-bare is-");
	});

	test("an old film@1 draws as one such row, its poster large", () => {
		const [img] = media((renderWidget(sent("film@1", FIXTURES["film@1"].full)) as unknown as FakeElement).all());
		expect([img!.getAttribute("src"), img!.getAttribute("width"), img!.getAttribute("height")]).toEqual([FIXTURES["film@1"].full.poster, "144", "216"]);
	});
});

test("card@1's posts draw as entries@1's did, element for element", () => {
	const tree = (e: FakeElement | string): unknown => (typeof e === "string" ? e : [e.tagName, e.getAttribute("class"), e.getAttribute("href"), e.children.map(tree)]);
	const card = (k: string, d: unknown) => tree((renderWidget(sent(k, d)) as unknown as FakeElement).firstElementChild!.children[1]!);
	const posts = VARIANTS["card@1"].posts;
	expect(card("card@1", posts)).toEqual(card("entries@1", { title: posts.title, rows: posts.parts[0]!.rows }));
});

test("a card@1 part that doesn't fit is left out, the rest drawn; with none left, the text", () => {
	const figure = { type: "figure", display: "3", unit: "rides" };
	const els = (renderWidget(sent("card@1", { title: "t", parts: [{ type: "figure" }, figure] })) as unknown as FakeElement).all();
	expect(els[1]!.tagName).toBe("figure");
	expect(els.some((e) => e.textContent === "3")).toBe(true);
	const none = renderWidget({ ...sent("card@1", { title: "t", parts: [figure] }), data: { title: "t", parts: [{ type: "nope" }] } }) as unknown as FakeElement;
	expect(none.tagName).toBe("p");
});

describe("old events still draw, sent upgraded", () => {
	const kinds = ["stat@1", "entries@1", "film@1"];
	test("a stored session's turn (stat@1, entries@1 and film@1), as the Worker replays it, draws as cards", () => {
		const events = kinds.map((k, i) => ({ ...sent(k, fixtures[k]!.full), id: `w${i + 1}` }));
		const view = parseSessionMessage({ type: "view", view: {}, expiresAt: 1, turns: [{ n: 1, q: "q", events, done: true }] });
		const replayed = (view as { turns: { events: unknown[] }[] }).turns[0]!.events.map((e) => parseEvent(e) as WidgetEvent);
		for (const w of replayed) {
			const card = (renderWidget(w) as unknown as FakeElement).firstElementChild as FakeElement;
			expect(card.tagName).toBe("figure");
			expect(card.dataset.kind).toBe("card@1");
		}
	});
	test("a stored stat@1 moment (a release), as the Worker sends it, draws its figure and note", () => {
		const stat = upgradeWidget({ kind: "stat", v: 1, text: "release", data: { name: "github", title: "GitHub · new release", display: "v0.1.6", unit: "dotgrid", caption: "released just now" } });
		const [m] = readMoments({ moments: [{ kind: "release", key: "release:tatimblin/dotgrid@v0.1.6", at: 0, leftMs: 60_000, widget: stat }] }, 0);
		const els = (renderWidget(m!.widget) as unknown as FakeElement).all();
		expect(els[1]!.dataset.kind).toBe("card@1");
		expect(els.some((e) => e.textContent === "released just now")).toBe(true);
		expect(els.some((e) => (e.getAttribute("class") ?? "").includes("ds-figure") && e.textContent.startsWith("v0.1.6"))).toBe(true);
	});
	test("an old kind sent as it was (an older Worker's) is its text", () => {
		const p = renderWidget(raw("stat@1", FIXTURES["stat@1"].full)) as unknown as FakeElement;
		expect(p.tagName).toBe("p");
		expect(p.textContent).toBe(CARDS.get("stat@1")!.text(FIXTURES["stat@1"].full as never));
	});
});

test("a kind the client doesn't know, or data that doesn't fit, is the widget's text", () => {
	for (const w of [sent("stat@1", { title: "no value" }), { ...sent("stat@1", FIXTURES["stat@1"].full), kind: "nope" }]) {
		const p = renderWidget(w) as unknown as FakeElement;
		expect(p.tagName).toBe("p");
		expect(p.textContent).toBe(w.text);
	}
});

describe("theme@2", () => {
	const draw = (data: unknown) => (renderWidget(sent("theme@2", data)) as unknown as FakeElement).all();
	const text = (els: FakeElement[], cls: string) => els.filter((e) => (e.getAttribute("class") ?? "").split(" ").includes(cls)).map((e) => e.textContent);

	test("a token sheet: each colour's swatch and hex, the ink's and accent's graded contrast, the derived two, the prompt", () => {
		const d = FIXTURES["theme@2"].full;
		const els = draw(d);
		expect(text(els, "chat-theme__name")).toEqual(["midnight matcha"]);
		expect(text(els, "chat-theme__token")).toEqual(["paper", "ink", "accent", "soft", "line", "prompt"]);
		expect(text(els, "chat-theme__hex")).toEqual([d.theme.paper, d.theme.ink, d.theme.accent, d.vars.soft, d.vars.line]);
		const grades = text(els, "chat-theme__grade");
		expect(grades[0]).toBe("");
		expect(grades[1]).toMatch(/^\d+\.\d:1 AAA$/);
		expect(grades[2]).toMatch(/^\d+\.\d:1 (AAA|AA|AA·lg)$/);
		expect(grades.slice(3)).toEqual(["derived", "derived"]);
		expect(text(els, "chat-theme__style")).toEqual(["rainbow"]);
		expect(els.find((e) => (e.getAttribute("class") ?? "").includes("chat-theme__sample"))?.getAttribute("class")).toBe("chat-theme__sample is-rainbow");
		const swatches = els.filter((e) => e.getAttribute("class") === "chat-theme__swatch").map((e) => e.getAttribute("style"));
		expect(swatches).toEqual([d.theme.paper, d.theme.ink, d.theme.accent, d.vars.soft, d.vars.line].map((c) => `--swatch: ${c}`));
		expect(text(els, "chat-theme__lasts")).toEqual(["on this link for 24 hours"]);
	});
	test("with no page to edit (no look): read-only, no fields, no restore", () => {
		const els = draw(FIXTURES["theme@2"].minimal);
		expect(els.some((e) => e.tagName === "input" || e.tagName === "button")).toBe(false);
		expect(text(els, "chat-theme__lasts")).toEqual([]);
	});
});

/** An element's words, one space between its cells. */
const words = (e: FakeElement) => e.textContent.replace(/\s+/g, " ").trim();

describe("tally@1", () => {
	const draw = (data: unknown) => (renderWidget(sent("tally@1", data)) as unknown as FakeElement).all();
	const text = (els: FakeElement[], cls: string) => els.filter((e) => (e.getAttribute("class") ?? "").split(" ").includes(cls)).map((e) => e.textContent);

	test("stat's shape: the count and its unit, the figures a line each, the window in the foot", () => {
		const els = draw(VARIANTS["tally@1"].softballRecord);
		expect(text(els, "ds-figure")).toEqual(["58–27–1 record"]);
		expect(els.filter((e) => e.tagName === "li").map(words)).toEqual(["seasons 11", "title 1", "finals 7", "run differential +450"]);
		expect(text(els, "chat-widget__foot")).toEqual(["Jun 7, 2022 – Dec 15, 2026"]);
	});

	test("the comparison a line with its delta; the headline a link when it has one; one or other by the value", () => {
		const els = draw(VARIANTS["tally@1"].code30);
		expect(els.find((e) => e.tagName === "a")!.getAttribute("href")).toBe("https://github.com/tatimblin");
		expect(words(els.find((e) => e.tagName === "li")!)).toBe("the 30 days before 204 (35 fewer)");
		expect(text(els, "chat-widget__foot")).toEqual(["Nov 18 – Dec 17, rolling"]);
		expect(text(draw(FIXTURES["tally@1"].minimal), "ds-figure")).toEqual(["1 ride"]);
	});
});

test("entries@1 for posts: the lead as given; a post opens in the tray, a demo on the site in the same tab, a place elsewhere in a new tab", () => {
	const all = (d: unknown) => (renderWidget(sent("entries@1", d)) as unknown as FakeElement).all();
	const els = all(VARIANTS["entries@1"].mostRead);
	const leads = els.filter((e) => (e.getAttribute("class") ?? "").includes("chat-rows__value is-lead")).map((e) => e.textContent);
	expect(leads).toEqual(["30 reads", "a few reads"]);
	const links = els.filter((e) => e.tagName === "a");
	expect(links.map((a) => a.getAttribute("href"))).toEqual(["/txt/no-honey-we-have-a-dashboard-at-home/", "https://tristantimblin.dev/demo/trie-autocomplete/"]);
	expect(links.map((a) => a.getAttribute("target"))).toEqual([null, null]);
	const demo = all(VARIANTS["entries@1"].demo).find((e) => e.tagName === "a")!;
	expect(demo.getAttribute("target")).toBeNull();
	const place = all({ title: "eating", rows: [{ title: "Quispe", href: "https://quispe.es/" }] }).find((e) => e.tagName === "a")!;
	expect(place.getAttribute("target")).toBe("_blank");
});

describe("series@1 and body@1", () => {
	const draw = (key: string, data: unknown) => (renderWidget(sent(key, data)) as unknown as FakeElement).all();
	const imgs = (els: FakeElement[]) => els.filter((e) => e.getAttribute("role") === "img");

	test("a line a series, each an image named by its ends and gain", () => {
		const lines = imgs(draw("series@1", FIXTURES["series@1"].full));
		expect(lines.map((e) => e.tagName)).toEqual(["div", "div", "div"]);
		expect(lines[0]!.getAttribute("aria-label")).toBe("bench press, barbell: 185 to 225 (+40 lb)");
	});

	test("bars: a series one image named as its line is, a bar a point, a mark its state's tint; the line by default", () => {
		const v = VARIANTS["card@1"];
		const runs = imgs(draw("card@1", v.softballRuns));
		expect(runs).toHaveLength(1);
		expect(runs[0]!.getAttribute("aria-label")).toBe("runs, a game: 9 to 15");
		const barsOf = (e: FakeElement) => e.all().filter((x) => (x.getAttribute("class") ?? "").startsWith("chat-bars__bar"));
		const bars = barsOf(runs[0]!);
		expect(bars).toHaveLength(9);
		expect(bars.slice(0, 2).map((e) => e.getAttribute("class"))).toEqual(["chat-bars__bar is-on", "chat-bars__bar is-miss"]);
		// The 0-run loss: the grid's dot, not nothing.
		expect(bars[4]!.getAttribute("class")).toBe("chat-bars__bar is-off");
		expect(imgs(draw("card@1", v.ridesMonthsBoth)).map((e) => barsOf(e).length)).toEqual([12, 12]);
		const line = draw("card@1", { ...v.ridesMonths, parts: v.ridesMonths.parts.map(({ mode: _, ...p }: { mode?: string }) => p) });
		expect(barsOf(line[0]!)).toHaveLength(0);
		expect(line.filter((e) => e.getAttribute("class") === "chat-area")).toHaveLength(1);
		// One wide series with its ends: bars the same way, named by its ends.
		const wide = imgs(draw("card@1", { title: "t", parts: [{ type: "chart", mode: "bars", series: [{ label: "miles", points: [{ x: "2026-12-01", y: 1 }, { x: "2026-12-02", y: 2 }] }], ends: ["Dec 1 · 1", "Dec 2 · 2"] }] }));
		expect(wide.map((e) => [e.getAttribute("class"), e.getAttribute("aria-label"), barsOf(e).length])).toEqual([["chat-bars", "Dec 1 · 1 to Dec 2 · 2", 2]]);
	});

	test("a stack: one image, a column a month, a shade a series, a row at least for any; then its key", () => {
		const months = ["2026-10-01", "2026-11-01", "2026-12-01"];
		const s = (label: string, sub: string, ys: number[]) => ({ label, sub, points: ys.map((y, i) => ({ x: months[i]!, y })) });
		const els = draw("card@1", { title: "t", parts: [{ type: "chart", mode: "bars", stack: true, series: [s("TypeScript", "75%", [90, 0, 300]), s("Rust", "25%", [30, 0, 100]), s("Shell", "<1%", [0, 0, 1])] }] });
		const [img, ...others] = imgs(els);
		expect(others).toEqual([]);
		expect(img!.getAttribute("aria-label")).toBe("by month, Oct 2026 to Dec 2026");
		const cols = img!.all().filter((e) => ["chat-bars__stack", "chat-bars__bar is-off"].includes(e.getAttribute("class") ?? ""));
		expect(cols.map((c) => c.all().filter((e) => e.getAttribute("class")?.startsWith("chat-shade")).map((e) => [e.getAttribute("class"), e.getAttribute("style")]))).toEqual([
			[["chat-shade is-0", "block-size:15px"], ["chat-shade is-1", "block-size:6px"]],
			[],
			[["chat-shade is-0", "block-size:54px"], ["chat-shade is-1", "block-size:18px"], ["chat-shade is-2", "block-size:3px"]],
		]);
		expect(els.filter((e) => e.getAttribute("class") === "chat-key__row").map((e) => e.textContent)).toEqual(["TypeScript75%", "Rust25%", "Shell<1%"]);
	});

	test("a line's ground: its own rows of dots, a missed week down to the floor", () => {
		const on = (x: string, y: number) => ({ x, y });
		expect(areaEdge([on("2026-11-02", 5), on("2026-11-09", 10), on("2026-11-23", 5)])).toBe(
			"--edge:polygon(calc(round(down,0cqw,3px) - .5px) 100%,calc(round(down,0cqw,3px) - .5px) 32.5px,calc(round(down,25cqw,3px) - .5px) 32.5px,calc(round(down,25cqw,3px) - .5px) -0.5px,calc(round(down,50cqw,3px) - .5px) -0.5px,calc(round(down,50cqw,3px) - .5px) 100%,calc(round(down,75cqw,3px) - .5px) 100%,calc(round(down,75cqw,3px) - .5px) 32.5px,calc(round(down,100cqw,3px) - .5px) 32.5px,calc(round(down,100cqw,3px) - .5px) 100%)",
		);
	});

	test("the figure: one image named by its groups; a layer a lit muscle, masked in the accent at its level", () => {
		const els = draw("body@1", VARIANTS["body@1"].lately);
		const fig = els.find((e) => e.getAttribute("class") === "chat-figure")!;
		expect(fig.getAttribute("role")).toBe("img");
		expect(fig.getAttribute("aria-label")).toStartWith("Muscle figure, worked: chest");
		const layers = fig.all().filter((e) => e.getAttribute("class") === "chat-figure__layer");
		// upper_back lights traps.
		expect(layers.map((e) => e.getAttribute("style")!.match(/layer-(\w+)-320/)![1])).toEqual(["biceps", "triceps", "shoulders", "chest", "traps", "lats", "quadriceps"]);
		expect(layers[0]!.getAttribute("style")).toEndWith(";opacity:0.55");
		expect(layers[1]!.getAttribute("style")).toEndWith(";opacity:0.25");
		expect(fig.all().filter((e) => e.tagName === "img").map((e) => e.getAttribute("alt"))).toEqual([""]);
	});

	test("calendar: monospace rows, a cell its state's square or its mark, the heads over them, one image", () => {
		const els = draw("calendar@1", FIXTURES["calendar@1"].full);
		const grid = els.find((e) => e.getAttribute("class") === "chat-cal")!;
		expect(grid.getAttribute("role")).toBe("img");
		expect(grid.getAttribute("aria-label")).toBe("15 trained, 1 missed");
		expect(grid.getAttribute("style")).toBe("--cal-label:8ch");
		const rows = grid.all().filter((e) => e.getAttribute("class") === "chat-cal__row");
		expect(rows.map((r) => r.textContent)).toEqual(["MTWTFSS", "Nov 23", "Nov 30", "Dec 7", "Dec 14"]);
		const states = (r: FakeElement) => r.children.slice(1).map((c) => (c as FakeElement).getAttribute("class")!.replace("chat-cal__cell is-", ""));
		expect(states(rows[1]!)).toEqual(["off", "on", "on", "miss", "on", "on", "off"]);
		const ball = draw("calendar@1", VARIANTS["calendar@1"].softball);
		const cells = ball.filter((e) => (e.getAttribute("class") ?? "").startsWith("chat-cal__cell is-") && !e.getAttribute("class")!.includes("is-head"));
		expect(cells.slice(0, 2).map((e) => `${e.getAttribute("class")} ${e.textContent}`)).toEqual(["chat-cal__cell is-on is-mark W", "chat-cal__cell is-miss is-mark L"]);
		const bike = draw("calendar@1", VARIANTS["calendar@1"].bike);
		expect(bike.find((e) => e.getAttribute("class")?.includes("is-shade"))?.getAttribute("class")).toBe("chat-cal__cell is-on is-shade-2");
		expect(els.find((e) => e.getAttribute("class") === "chat-cal__legend")!.textContent).toBe("trainedmissed");
	});

	test("live, the line and its ends when the card has them", () => {
		const text = draw("body@1", FIXTURES["body@1"].full)[0]!.textContent;
		expect(text).toContain("just finished · 35 min ago");
		expect(text).toContain("Sep 21 · 195");
		expect(draw("body@1", FIXTURES["body@1"].minimal).some((e) => e.tagName === "svg")).toBe(false);
	});
});

describe("topics@1, the help and shrug tree", () => {
	const draw = (data: unknown, act?: (a: unknown) => void) =>
		(renderWidget(sent("topics@1", data), act as never) as unknown as FakeElement).all();
	const cls = (e: FakeElement) => (e.getAttribute("class") ?? "").split(" ");

	test("the 404 line: the code, the slug dim, or the plain line without one", () => {
		const full = draw(FIXTURES["topics@1"].full);
		const line = full.find((e) => cls(e).includes("chat-topics__404"))!;
		expect(line.textContent).toBe("404 favorite-color not found. That part of me hasn't uploaded yet.");
		expect(full.find((e) => cls(e).includes("chat-topics__slug"))!.textContent).toBe("favorite-color");
		const plain = draw({ ...FIXTURES["topics@1"].full, missing: {} }).find((e) => cls(e).includes("chat-topics__404"))!;
		expect(plain.textContent).toBe("404 · that part of me hasn't uploaded yet.");
		// Help's tree has none.
		expect(draw(FIXTURES["topics@1"].minimal).some((e) => cls(e).includes("chat-topics__404"))).toBe(false);
	});

	test("a list item a topic: its name plain words, its question the one button, the glyphs and emoji hidden", () => {
		const els = draw(FIXTURES["topics@1"].full);
		const items = els.filter((e) => e.tagName === "li");
		expect(items).toHaveLength(4);
		const buttons = els.filter((e) => e.tagName === "button");
		expect(buttons.map((b) => b.textContent)).toEqual(["how far have you biked?", "what are you listening to?", "where have you loved eating?", "switch to night"]);
		for (const e of els.filter((x) => cls(x).some((c) => c === "chat-topics__glyph" || c === "chat-topics__emoji" || c === "chat-topics__bar")))
			expect(e.getAttribute("aria-hidden")).toBe("true");
		const glyphs = els.filter((e) => cls(e).includes("chat-topics__glyph")).map((e) => e.textContent);
		expect(glyphs.filter((g) => g.startsWith("├") || g.startsWith("└──") && g.length === 3)).toEqual(["├──", "├──", "├──", "└──"]);
		expect(els.find((e) => cls(e).includes("chat-topics__name"))!.textContent).toBe("rides:");
		expect(els.find((e) => cls(e).includes("chat-topics__progress"))!.textContent).toBe("███░░░░░░ uploading · 3 things so far, plus the paint");
	});

	test("a question asks its prompt when clicked", () => {
		const asked: unknown[] = [];
		const button = draw(FIXTURES["topics@1"].full, (a) => asked.push(a)).find((e) => e.tagName === "button")!;
		button.listeners.click![0]!({ detail: 0 });
		expect(asked).toEqual([{ type: "ask", prompt: "how far have you biked?" }]);
	});
});

test("rows draw as entries with a lead, a line or a post, or titles alone; else dense; none says so", () => {
	const list = (d: unknown) => (renderWidget(sent("list@1", d)) as unknown as FakeElement).all().find((e) => e.tagName === "ol" || e.tagName === "ul")!.getAttribute("class");
	const entries = (d: unknown) => (renderWidget(sent("entries@1", d)) as unknown as FakeElement).all().find((e) => e.tagName === "ol" || e.tagName === "ul")!.getAttribute("class");
	expect(list({ title: "t", items: [{ label: "a", value: "1" }] })).toBe("chat-rows ds-list-bare is-dense");
	expect(list({ title: "t", items: [{ label: "a", detail: "d" }] })).toBe("chat-rows ds-list-bare is-dense");
	const none = (renderWidget(sent("list@1", { title: "t", items: [] })) as unknown as FakeElement).all();
	expect([none.some((e) => e.tagName === "ol"), none.some((e) => e.tagName === "p" && e.textContent === "none")]).toEqual([false, true]);
	expect(entries({ title: "t", rows: [{ title: "a", lead: "9/10", meta: "m" }] })).toBe("chat-rows ds-list-bare is-entries");
	expect(entries({ title: "t", rows: [{ title: "a" }] })).toBe("chat-rows ds-list-bare is-entries");
	// No field tells these apart from the other kind's rows, and no tool sends them
	// (every list@1 row has a value or a detail; every entries@1 row a lead): they
	// draw as the other kind's did.
	expect(list({ title: "t", items: [{ label: "a" }] })).toBe("chat-rows ds-list-bare is-entries");
	expect(entries({ title: "t", rows: [{ title: "a", meta: "m" }] })).toBe("chat-rows ds-list-bare is-dense");
});

test("a row's bar: a bar beside its value, hidden from the tree; a row without one as it was", () => {
	const els = (renderWidget(sent("card@1", VARIANTS["card@1"].topArtists)) as unknown as FakeElement).all();
	const bars = els.filter((e) => e.getAttribute("class") === "chat-rows__bar");
	expect(bars.map((e) => e.getAttribute("style"))).toEqual(["--bar:1", "--bar:0.88", "--bar:0.51", "--bar:0.27", "--bar:0.15"]);
	expect(bars.every((e) => e.getAttribute("aria-hidden") === "true")).toBe(true);
	const plain = (renderWidget(sent("card@1", { title: "t", parts: [{ type: "rows", rows: [{ title: "a", value: "1" }] }] })) as unknown as FakeElement).all();
	expect(plain.some((e) => e.getAttribute("class") === "chat-rows__bar")).toBe(false);
});
