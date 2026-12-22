// The cases zod-lite.test.ts runs through zod and through zod-lite: every
// way the page reads what it's sent (parseEvent, parseSessionMessage, the
// theme, the cards it draws, links, a live track), each on the protocol's
// fixtures and variants and on mutations of them. The inputs are made the
// same in both worlds (a seeded generator), so their answers compare case
// by case.
//
// The test's second process (zod/mini swapped for zod-lite, as the page's
// build does) runs `main`, which prints each case's answer, hashed, as
// JSON.

import { createHash } from "node:crypto";
import chatOpening from "../../../src/data/chat-opening.json";
import { CARDS } from "./cards";
import { FIXTURES, VARIANTS } from "./cards/fixtures";
import { themeData, ThemeData } from "./cards/theme";
import { trackFromStream, type StreamState } from "./cards/track";
import { parseEvent, readWith } from "./events";
import { readFrame } from "./parts/frame";
import { parseAskerTag, parseSessionId, parseSessionMessage } from "./session";
import { PRESETS, Theme } from "./theme";
import { isHttpsUrl } from "./url";

// ---- the inputs ----------------------------------------------------------------

/** Cases each of which needs a default, a transform or a cleaning the page
 *  relies on (the test checks zod's answer for each, and each is a base
 *  of its target, so zod-lite answers the same for it and its mutations). */
const LONG = `vs ${"The Longest Team Name ".repeat(4)}· semifinal`;
export const WITNESSES = {
	/** A figure's `exact` defaults to true. */
	exact: { title: "t", parts: [{ type: "figure", display: "3" }] },
	/** A row's detail past 80 is cut to 80 with "…", between graphemes. */
	detail: { title: "t", parts: [{ type: "rows", rows: [{ title: "a", detail: LONG }, { title: "b", detail: `${"x".repeat(76)}👩‍💻👩‍💻` }] }] },
	/** A link is trimmed; a link that isn't https takes its part out. */
	href: { title: "t", parts: [{ type: "figure", display: "3", href: " https://example.com/a " }, { type: "figure", display: "4", href: "javascript:alert(1)" }] },
	/** A theme card's `shared` defaults to false. */
	shared: { theme: PRESETS.paper, vars: { soft: "#8f8a80", line: "#dcd7ce" }, contrast: { ink: 13.4, accent: 3.1 } },
	/** An event's strings are cleaned before they're read. */
	clean: { type: "text", id: "t9", delta: "a\x1b[2J\u202eb\u200bc" },
};

const fixtures = FIXTURES as Record<string, { full: unknown; minimal: unknown }>;
const variants = VARIANTS as Record<string, Record<string, unknown>>;

/** Every payload the protocol keeps of a kind: its fixtures and variants. */
const payloads = (key: string) => [fixtures[key]!.full, fixtures[key]!.minimal, ...Object.values(variants[key] ?? {}), ...(key === "card@1" ? [WITNESSES.exact, WITNESSES.detail, WITNESSES.href] : [])];

const opening: unknown[] = chatOpening.events;

const widget = (key: string, data: unknown, extra: object = {}) => {
	const [kind, v] = key.split("@");
	return { type: "widget", id: "w1", tool: "c1", kind, v: Number(v), status: "ready", data, text: "words", ...extra };
};

const EVENTS: unknown[] = [
	{ type: "start", v: 2, id: "m1" },
	{ type: "text", id: "t1", delta: "Hello." },
	{ type: "text", id: "t2", delta: " more", by: "model" },
	{ type: "tool", id: "c1", name: "rides", args: { month: "2026-11", limit: 3, all: false, tags: ["a", "b"] }, state: "running" },
	{ type: "tool", id: "c2", name: "quote", args: {}, state: "done" },
	widget("card@1", fixtures["card@1"]!.full),
	widget("theme@2", fixtures["theme@2"]!.full),
	widget("topics@1", fixtures["topics@1"]!.minimal, { status: "error" }),
	{ type: "widget", id: "w4", kind: "stat", v: 1, status: "error", text: "no data" },
	{ type: "heading", id: "h1", runs: [{ text: "I know " }, { text: "my rides", action: { type: "ask", prompt: "rides?" } }] },
	{ type: "suggest", id: "s1", items: [{ id: "rides.lifetime", label: "the site", action: { type: "ask", prompt: "what is this site?" } }] },
	{ type: "limit", reason: "rate", text: "Slow down." },
	{ type: "error", id: "w1", text: "That broke." },
	{ type: "error", text: "Something broke." },
	{ type: "session", id: "k1", session: "abcdefghijklmnopqrstuv", expiresAt: 1_766_000_000_000, turn: 2 },
	{ type: "busy", text: "Someone else is asking." },
	{ type: "note", id: "n1", text: "(starting a new conversation)" },
	{ type: "remove", id: "w1" },
	{ type: "done" },
	// Never a client's: the Worker keeps it.
	{ type: "state", id: "x1", state: { v: 4, issuedAt: 1, cid: "abcdefghijklmnop", turns: 1, transcript: [], sig: "a".repeat(43) } },
	...opening,
	WITNESSES.clean,
];

const SESSION_MESSAGES: unknown[] = [
	{ type: "view", view: {}, expiresAt: 1_766_000_000_000 },
	{ type: "view", view: { theme: PRESETS.matcha }, expiresAt: 1, turns: [{ n: 1, q: "hi", events: EVENTS.slice(0, 4), done: true, from: "abcdefgh" }, { n: 2, q: "more", events: [], done: false, cut: true }] },
	{ type: "view", view: { prompt: "rainbow" }, expiresAt: 5 },
	{ type: "turn", n: 3, q: "how far?", events: EVENTS.slice(4, 7), start: true, from: "Tag_0123456789" },
	{ type: "turn", n: 3, q: "how far?", events: [], end: true },
];

const THEME_DATA: unknown[] = [
	WITNESSES.shared,
	...Object.values(PRESETS).map((t) => themeData(t)),
	themeData(PRESETS.night, true, 1_766_000_000_000),
	{ ...themeData(PRESETS.sky), only: "palette" },
	{ ...themeData({ ...PRESETS.paper, prompt: "rainbow" }), only: "prompt" },
];

const URLS = ["https://example.com", " https://example.com/a?b=c#d ", "http://example.com", "javascript:alert(1)", "data:text/html,x", "//example.com", "/txt/", "https://", "https://user:pw@example.com:8080/", "HTTPS://EXAMPLE.COM", "https://exa mple.com", "https://例え.jp/", ""];

const STREAMS: StreamState[] = [
	{ track: "Dive", artists: "Big Thief", album: "Messy", url: "https://open.spotify.com/track/x", cover: "https://i.scdn.co/image/a", playing: true, progress: 60_000, duration: 180_000, at: 1_766_000_000_000 },
	{ track: "Dive", artists: "", album: "", url: "javascript:x", playing: false, progress: 0, duration: 0, at: 1 },
	{ track: "A‮\x1b[2J B", artists: "C", album: "D", url: "https://e.com", covers: [{ url: "https://i.scdn.co/image/b", width: 300 }], playing: true, progress: 200_000, duration: 180_000, at: 5.5 },
];

// ---- what the page asks of them ------------------------------------------------

type Read = (x: unknown) => unknown;
const parsed = (s: { safeParse(x: unknown): { success: boolean; data?: unknown } }): Read => (x) => {
	const r = s.safeParse(x);
	return r.success ? { data: r.data } : "refused";
};
/** The kinds the page draws (DRAWN in src/chat/cards), as readWith takes them. */
const PAGE_KINDS = new Map(["card@1", "theme@2", "topics@1"].map((k) => [k, CARDS.get(k)!]));

interface Target {
	name: string;
	read: Read;
	bases: unknown[];
}

export const TARGETS: Target[] = [
	{ name: "parseEvent", read: parseEvent, bases: EVENTS },
	{ name: "parseSessionMessage", read: parseSessionMessage, bases: SESSION_MESSAGES },
	{ name: "parseSessionId", read: parseSessionId, bases: ["abcdefghijklmnopqrstuv", "ABC-_0123456789abcdefgh"] },
	{ name: "parseAskerTag", read: parseAskerTag, bases: ["abcdefgh", "Tag_0123456789"] },
	{ name: "Theme", read: parsed(Theme), bases: Object.values(PRESETS) },
	{ name: "ThemeData", read: parsed(ThemeData), bases: THEME_DATA },
	{ name: "isHttpsUrl", read: isHttpsUrl, bases: URLS },
	{ name: "readFrame", read: readFrame, bases: payloads("card@1") },
	{ name: "readWith (the page's kinds)", read: (x) => readWith(PAGE_KINDS, x as never), bases: [...payloads("card@1").map((d) => widget("card@1", d)), ...THEME_DATA.map((d) => widget("theme@2", d)), ...payloads("topics@1").map((d) => widget("topics@1", d))] },
	{ name: "trackFromStream", read: (x) => trackFromStream(x as StreamState), bases: STREAMS },
	// Every kind's schema, the page's three and the rest: the same pieces.
	...[...CARDS].map(([key, kind]) => ({ name: key, read: parsed(kind.schema), bases: payloads(key) })),
];

// ---- mutations -----------------------------------------------------------------

/** mulberry32: the same cases in both worlds. */
function random(seed: number) {
	return () => {
		seed |= 0;
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** What any field may be swapped for: every type, each edge a check has. */
const PALETTE: unknown[] = [
	undefined, null, true, false, 0, -0, 1, -1, 0.5, 2 / 3, 0.55, 0.25, 2, 21, 22, 59, 60, 1e21, 2 ** 53, -(2 ** 53), NaN, Infinity,
	"", " ", "x", "a b", "  x  ", "on", "W", "■■", "😀", "#ffffff", "#FFFFFF", "#fff", "2026-12-01", "2026-1-1", "lean", "rainbow",
	"https://example.com/a", " https://example.com/a ", "http://example.com", "javascript:alert(1)",
	"abcdefghijklmnopqrstuv", "‮\x1b[2Jx", "<img src=x onerror=alert(1)>", "a".repeat(300),
	[], [1], ["x"], {}, { extra: 1 },
	// Not from JSON, but read the same: not plain, a key inherited.
	new Date(0), new Map(), Object.create({ extra: 1 }),
];

/** Strings at a length a check is on either side of. */
const LENGTHS = [1, 2, 8, 9, 16, 17, 22, 23, 24, 25, 32, 33, 64, 65, 79, 80, 81, 200, 201, 600, 601];

type Path = (string | number)[];

function paths(v: unknown, at: Path = []): Path[] {
	const out: Path[] = [at];
	if (Array.isArray(v)) v.forEach((x, i) => out.push(...paths(x, [...at, i])));
	else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) out.push(...paths(x, [...at, k]));
	return out;
}
const get = (v: unknown, p: Path): unknown => p.reduce<unknown>((o, k) => (o as Record<string | number, unknown>)?.[k], v);

/** `v` with what's at `p` made `to(old)`; DELETE takes it out. */
const DELETE = Symbol();
function at(v: unknown, p: Path, to: (old: unknown) => unknown): unknown {
	if (!p.length) return to(v);
	const [k, ...rest] = p as [string | number, ...Path];
	const copy = (Array.isArray(v) ? [...v] : { ...(v as object) }) as Record<string | number, unknown>;
	const next = at(copy[k], rest, to);
	if (next === DELETE) {
		if (Array.isArray(copy)) (copy as unknown[]).splice(k as number, 1);
		else delete copy[k];
	} else copy[k] = next;
	return copy;
}

/** Each way a value can be changed in place: swapped for a palette value
 *  or a value from elsewhere in the inputs, taken out, and by its type:
 *  a string at each length that matters, padded, with marks; a number off
 *  by a bit; a list shorter, longer, empty; an object with keys it
 *  doesn't know (`__proto__` among them). */
function changes(old: unknown, pool: unknown[], rnd: () => number): unknown[] {
	const out: unknown[] = [...PALETTE, DELETE];
	for (let i = 0; i < 6; i++) out.push(pool[Math.floor(rnd() * pool.length)]);
	if (typeof old === "string") {
		const s = old || "x";
		for (const n of LENGTHS) out.push(s.repeat(Math.ceil(n / s.length)).slice(0, n));
		out.push(` ${old}`, `${old} `, old.toUpperCase(), `${old}\n${old}`, "é".repeat(50), "👩‍💻".repeat(30), `${s.slice(0, 70)}${"👍🏽".repeat(8)}`);
	} else if (typeof old === "number") out.push(old + 1, old - 1, -old, old + 0.5, old * 1000, Math.round(old), String(old));
	else if (Array.isArray(old)) {
		const more = (n: number) => Array.from({ length: n }, (_, i) => old[i % Math.max(1, old.length)]);
		out.push(old.slice(1), old.slice(0, -1), [...old, old.at(-1)], [...old].reverse(), ...(old.length ? [3, 5, 7, 9, 17, 21, 54, 61].map(more) : []));
	} else if (old && typeof old === "object") {
		out.push({ ...old, extra: "x" }, JSON.parse(`{"__proto__":{"polluted":1},"x":1}`), { ...old, ...JSON.parse(`{"__proto__":[1]}`) }, { ...old, constructor: "x" });
	}
	return out;
}

/** Every value in the inputs, for swapping one field's for another's: an
 *  enum's other members, another kind's type, an id where a name goes. */
function leaves(v: unknown, out: unknown[] = []): unknown[] {
	if (Array.isArray(v)) v.forEach((x) => leaves(x, out));
	else if (v && typeof v === "object") Object.values(v).forEach((x) => leaves(x, out));
	else out.push(v);
	return out;
}

const POOL = [...new Set(TARGETS.flatMap((x) => leaves(x.bases)))];

/** Random runs of changes a base gets, after each single one. */
const COMBOS = 200;

/** A target's inputs: each base, each single change at each place in it,
 *  then random runs of two to four changes. */
export function inputs(t: Target): unknown[] {
	const rnd = random(t.name.length * 7919 + t.bases.length);
	const out: unknown[] = [];
	for (const base of t.bases) {
		out.push(base);
		for (const p of paths(base)) for (const c of changes(get(base, p), POOL, rnd)) out.push(at(base, p, () => c));
		for (let i = 0; i < COMBOS; i++) {
			let v = base;
			for (let n = 2 + Math.floor(rnd() * 3); n > 0; n--) {
				const ps = paths(v);
				const p = ps[Math.floor(rnd() * ps.length)]!;
				const cs = changes(get(v, p), POOL, rnd);
				v = at(v, p, () => cs[Math.floor(rnd() * cs.length)]);
			}
			out.push(v);
		}
	}
	return out.map((v) => (v === DELETE ? undefined : v));
}

// ---- answers -------------------------------------------------------------------

/** A value as a string that tells apart what equality might not: -0,
 *  undefined vs a key left out, key order, an object's prototype. */
function canon(v: unknown): string {
	if (v === undefined) return "u";
	if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
	if (typeof v !== "object" || v === null) return JSON.stringify(v) ?? String(v);
	const proto = Object.getPrototypeOf(v);
	const tag = proto === Object.prototype || proto === Array.prototype ? "" : `proto(${proto === null ? "null" : canon({ ...proto })})`;
	if (Array.isArray(v)) return `${tag}[${v.map(canon).join(",")}]`;
	return `${tag}{${Object.keys(v)
		.map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
		.join(",")}}`;
}

/** What `read` answers for `x`: its value, or what it threw. */
function answer(read: Read, x: unknown): string {
	try {
		return canon(read(x));
	} catch (e) {
		return `threw ${(e as Error).message}`;
	}
}

/** Which zod this world runs: zod's schemas carry `_zod`, zod-lite's don't. */
export const world = () => ("_zod" in Theme ? "zod" : "zod-lite");

/** Hashed, so 380,000 answers cross the child's stdout as a few MB. */
const hash = (s: string) => createHash("sha1").update(s).digest("base64");

/** Every target's answers, each hashed. */
export function answers(): Record<string, string[]> {
	const out: Record<string, string[]> = {};
	for (const t of TARGETS) out[t.name] = inputs(t).map((x) => hash(answer(t.read, x)));
	return out;
}

/** Prints this world's answers, as the test reads them. */
export const main = () => process.stdout.write(JSON.stringify({ world: world(), answers: answers() }));

/** A refusal's answer, hashed: null, false, or a schema's "refused". */
export const REFUSED = new Set(["null", "false", '"refused"'].map(hash));
