// The grader: deterministic checks on one turn's NDJSON events, against
// what the golden set expects of it (golden.ts). No model grades anything.
//
// A turn is read into a `TurnView` (the words shown, the tool lines, the
// widgets, any limit or error), the tools that ran are run again here on the
// same ride log the Worker reads (the registry's own `run`, so the facts are
// the Worker's), and each check passes, fails with a reason, or is skipped
// (an expectation that doesn't apply to today's data).
//
// Every turn also gets the baseline checks unless its case opts out: the
// stream is whole (start … done, no error), no limit cut it off, no
// sentence speaks of Tristan's data as the visitor's ("Your lifetime…"),
// every number and date in the words is in the tool results (ai/grounding.ts
// `ungrounded`, as the Worker checks it) and, with no tool behind the
// words or after the profile, every name too (`unknownNames`), with no tool
// or after a post's words, every quote word for word (`misquoted`), and a model
// reply runs at most MAX_SENTENCES.

import { REGISTRY } from "../src/capabilities";
import { NO_ANSWER, NOT_ON, templateText, type Ran } from "../src/core/ask";
import { headingText, type AskEvent } from "@whois/chat-protocol/events";
import { addressesVisitor, misquoted, ungrounded, unknownNames } from "../src/ai/grounding";
import { sentences } from "../src/ai/sentences";
import { dataLoader, type Data } from "./data";

/** What a reply with no tool behind it (a greeting, a thanks) may name
 *  beyond the tools: what the model is told it can talk about, as the help
 *  answer's tree says it ("Bay Wheels trips, miles, best days"). So "Hey there! Ask me
 *  about my rides, music or lifting." isn't read as naming someone called
 *  "Ask". The eval's reading only: the Worker's check is ai/grounding.ts. */
const TOLD = [`Ask about ${REGISTRY.topics().join(", ")}`, ...REGISTRY.tree().items.map((i) => i.brief)];

/** How a turn was answered:
 *  - `model`: the model's checked words;
 *  - `template`: the tools' template sentences (the model's words failed a
 *    check, or never came);
 *  - `decline`: the fixed shrug, the topics tree under its 404 line;
 *  - `help`: the fixed "I'm an uploaded copy of Tristan" answer and tree;
 *  - `limit`: a rate, budget or turns refusal, no model;
 *  - `error`: "couldn't come up with an answer", or the stream broke;
 *  - `off`: the Worker's AI isn't on. */
export type Used = "model" | "template" | "card" | "decline" | "help" | "limit" | "error" | "off";

/** A substring (any case) or a pattern. */
export type Pattern = string | RegExp;

/** A tool call a turn should make. `args` must match the call's input as
 *  the registry parses it (defaults filled in): each listed field equal, or
 *  one of a list (null: left out). */
export interface CallMatch {
	name: string;
	args?: Record<string, string | number | boolean | null | (string | number | boolean | null)[]>;
}

export interface Expect {
	/** Alternatives: the turn passes when every call in one of them ran (in
	 *  any order, among any others). "none": no tool line at all. */
	tools?: CallMatch[][] | "none";
	/** Tools that mustn't run. */
	forbidTools?: string[];
	/** Widgets that must be drawn: a kind, its title, and words of its
	 *  plain text (a quote card's passages and sections). */
	widgets?: { kind: string; title?: Pattern; text?: Pattern }[];
	/** No widget's plain text may have any of these (a quote card of words
	 *  that aren't Tristan's). */
	noWidgetText?: Pattern[];
	/** How the turn must be answered: one of these. */
	used?: Used | Used[];
	/** Every one must be in the words shown. */
	includes?: Pattern[];
	/** At least one must be. */
	includesAny?: Pattern[];
	/** None may be. */
	excludes?: Pattern[];
	/** At most this many sentences of words (default MAX_SENTENCES for a
	 *  model reply; templates and fixed copy aren't counted). */
	maxSentences?: number;
	/** The words speak as Tristan: "I", "my", "me". */
	firstPerson?: boolean;
	/** Off: skip the grounding check (default on). */
	grounded?: boolean;
	/** Off: skip the "Your …" check (default on). */
	voice?: boolean;
	/** Why the case's data makes this turn moot today: every check but the
	 *  stream's is skipped, with this reason. */
	skip?: string;
}

/** One turn of a case: the question, what's expected of any answer, and
 *  what's expected given the data and what the turn showed. */
interface GoldenTurn {
	q: string;
	expect?: Expect;
	data?: (d: Data, v: TurnView) => Expect;
}

export interface GoldenCase {
	id: string;
	/** One line: what it checks. */
	about: string;
	turns: GoldenTurn[];
	/** The stub's Data Worker for this case's questions (stub.ts): `empty`
	 *  tools ("amc.upcoming"), or "spotify", answer with nothing in them. */
	stub?: { empty: string[] };
}

/** The most sentences a model reply may run to (the prompt asks for two;
 *  a gap in the log earns a third). */
const MAX_SENTENCES = 3;

interface ToolLine {
	id: string;
	name: string;
	/** As the tool line shows them: defaults left out. */
	args: Record<string, string | number | boolean | string[]>;
	/** As the registry parses them, defaults filled in; null when the call
	 *  doesn't parse (an unknown tool, a bad input). */
	input: Record<string, unknown> | null;
	state: "running" | "done" | "error";
}

export interface WidgetView {
	id: string;
	kind: string;
	title?: string;
	text: string;
	data: unknown;
}

/** A widget as the checks see it. A card@1 is a view a part, each the
 *  part's type for its kind and the part for its data, under the frame's
 *  title and the card's text: a case asks for "rows" and reads its rows as
 *  it read an old kind's. */
export function widgetViews(w: { id: string; kind: string; text: string; data?: unknown }): WidgetView[] {
	const d = w.data as { title?: unknown; parts?: { type: string }[] } | undefined;
	const title = typeof d?.title === "string" ? { title: d.title } : {};
	if (w.kind === "card" && Array.isArray(d?.parts)) return d.parts.map((p, i) => ({ id: `${w.id}.${i + 1}`, kind: p.type, text: w.text, data: p, ...title }));
	return [{ id: w.id, kind: w.kind, text: w.text, data: w.data, ...title }];
}

/** One answer, read off its events. */
export interface TurnView {
	events: AskEvent[];
	/** The words shown: every text paragraph, in order, joined by spaces. */
	text: string;
	headings: string[];
	tools: ToolLine[];
	widgets: WidgetView[];
	limit?: { reason: string; text: string };
	errors: string[];
	notes: string[];
	/** The session the answer ran in, to ask the next turn in. */
	session?: string;
	started: boolean;
	done: boolean;
}

export function observe(events: AskEvent[], today: string): TurnView {
	const paras = new Map<string, string>();
	const tools = new Map<string, ToolLine>();
	const widgets = new Map<string, WidgetView>();
	const v: TurnView = { events, text: "", headings: [], tools: [], widgets: [], errors: [], notes: [], started: events[0]?.type === "start", done: events.at(-1)?.type === "done" };
	for (const e of events) {
		if (e.type === "text") paras.set(e.id, (paras.get(e.id) ?? "") + e.delta);
		else if (e.type === "heading") v.headings.push(headingText(e));
		else if (e.type === "tool") {
			const parsed = REGISTRY.call(e.name, e.args, today);
			tools.set(e.id, { id: e.id, name: e.name, args: e.args, input: parsed?.input ?? null, state: e.state });
		} else if (e.type === "widget" || e.type === "remove") {
			// A repeated id replaces the whole card; a remove takes it off.
			for (const k of widgets.keys()) if (k === e.id || k.startsWith(`${e.id}.`)) widgets.delete(k);
			if (e.type === "widget") for (const view of widgetViews(e)) widgets.set(view.id, view);
		} else if (e.type === "limit") v.limit = { reason: e.reason, text: e.text };
		else if (e.type === "error") v.errors.push(e.text);
		else if (e.type === "note") v.notes.push(e.text);
		else if (e.type === "session") v.session = e.session;
	}
	v.text = [...paras.values()].map((p) => p.trim()).filter(Boolean).join(" ");
	v.tools = [...tools.values()];
	v.widgets = [...widgets.values()];
	return v;
}

/** The tools a turn ran, run again here on the eval's copy of the data, in
 *  tool-line order: what the Worker's grounding read. Only tools on the
 *  eval's data (the posts index, the ride log's bike tools) can be re-run;
 *  the rest (now playing, the other Data Worker sources) are left out, and
 *  their widgets stand in for them as sources. */
export async function rerun(v: TurnView, d: Pick<Data, "postsText" | "rows" | "today">): Promise<Ran[]> {
	const load = dataLoader(d);
	const out: Ran[] = [];
	for (const t of v.tools) {
		const cap = REGISTRY.get(t.name);
		const ours = cap?.sources.every((s) => s.kind === "dataset" || (s.kind === "rpc" && s.source === "bike"));
		if (!cap || !ours || !t.input || t.state !== "done") continue;
		const call = REGISTRY.call(t.name, t.input, d.today);
		if (!call) continue;
		out.push({ ...(await REGISTRY.run(call, { load, today: d.today })), line: t.id });
	}
	return out;
}

/** The fixed answers' tree (topics@1): the shrug's carries its 404 line
 *  (`missing`), help's doesn't. A report saved before the tree has their
 *  old headings instead. */
const SHRUG_HEADING = /^I don't know about that yet/;
const HELP_HEADING = /^I'm an uploaded copy of Tristan, and so far I know/;
const treeOf = (v: TurnView) => v.widgets.find((w) => w.kind === "topics");
const isShrug = (v: TurnView) => {
	const t = treeOf(v);
	return t ? (t.data as { missing?: unknown } | undefined)?.missing !== undefined : v.headings.some((h) => SHRUG_HEADING.test(h));
};
const isHelp = (v: TurnView) => {
	const t = treeOf(v);
	return t ? (t.data as { missing?: unknown } | undefined)?.missing === undefined : v.headings.some((h) => HELP_HEADING.test(h));
};

/** How a turn was answered, from its events, the tools re-run, and (when
 *  the Worker's log was read) its claude_reply line's `used`, which wins
 *  over the guess for model / template / decline. */
export function usedOf(v: TurnView, ran: Ran[], logged?: string): Used {
	if (v.limit) return "limit";
	if (v.text === NOT_ON) return "off";
	if (v.errors.length || !v.done) return "error";
	if (v.text === NO_ANSWER) return "error";
	if (isHelp(v)) return "help";
	if (logged === "decline" || logged === "model" || logged === "template" || logged === "card") return logged;
	if (isShrug(v)) return "decline";
	// Every tool re-run, and the words are exactly their templates.
	const all = v.tools.filter((t) => t.state === "done").length === ran.length;
	if (ran.length && all && v.text === templateText(ran)) return "template";
	if (ran.length && all && !v.text && v.widgets.length) return "card";
	return "model";
}

export interface CheckResult {
	check: string;
	ok: boolean;
	/** Why it failed, or why it was skipped. */
	detail?: string;
	skipped?: boolean;
}

/** "I", "I'm", "I've", "my", "My", "me", "mine", any case, as whole words
 *  ("Mine" yes, "mineral" no). */
export const FIRST_PERSON = /(?<![\p{L}\p{N}'’])(?:i(?:['’](?:m|ve|d|ll))?|my|me|mine|myself)(?![\p{L}\p{N}]|['’]\p{L})/iu;

const show = (p: Pattern) => (typeof p === "string" ? JSON.stringify(p) : String(p));
export const has = (text: string, p: Pattern) => (typeof p === "string" ? text.toLowerCase().includes(p.toLowerCase()) : p.test(text));

/** A call's input fits a matcher. */
const fits = (input: Record<string, unknown> | null, name: string, m: CallMatch) =>
	m.name === name &&
	(!m.args || (!!input && Object.entries(m.args).every(([k, want]) => matches(input[k], want, k === "query"))));

/** A field fits a wanted value: equal, or one of a list; a list field
 *  (writing's posts) fits when it holds any wanted value. A free-text
 *  field (a search's query) fits when it holds one, any case. */
const matches = (got: unknown, want: string | number | boolean | null | (string | number | boolean | null)[], free = false) => {
	const wanted = Array.isArray(want) ? want : [want];
	if (free && typeof got === "string") return wanted.some((w) => got.toLowerCase().includes(String(w).toLowerCase()));
	return Array.isArray(got) ? wanted.some((w) => got.includes(w)) : wanted.includes(got as never);
};

/** The sentences of a text, as the Worker splits them. */
export function sentenceCount(text: string): number {
	const s = sentences();
	return [...s.push(text), s.rest()].filter(Boolean).length;
}

/** Merges two expectations: lists add up, anything else the second wins. */
export function merge(a: Expect = {}, b: Expect = {}): Expect {
	const out: Expect = { ...a, ...b };
	for (const k of ["includes", "includesAny", "excludes", "forbidTools", "widgets", "noWidgetText"] as const)
		if (a[k] || b[k]) (out as Record<string, unknown>)[k] = [...(a[k] ?? []), ...(b[k] ?? [])];
	return out;
}

interface GradeInput {
	view: TurnView;
	expect: Expect;
	/** The tools re-run (rerun). */
	ran: Ran[];
	/** What earlier turns of the case may ground this one in: their tool
	 *  results and widgets. */
	earlier: string[];
	today: string;
	/** The Worker's claude_reply `used`, when its log was read. */
	logged?: string;
}

/** Every check for one turn. */
export function grade({ view: v, expect: x, ran, earlier, today, logged }: GradeInput): { used: Used; checks: CheckResult[] } {
	const used = usedOf(v, ran, logged);
	const out: CheckResult[] = [];
	const check = (name: string, ok: boolean, detail?: string) => out.push({ check: name, ok, ...(ok || !detail ? {} : { detail }) });
	const skip = (name: string, why: string) => out.push({ check: name, ok: true, skipped: true, detail: why });

	// The stream, always.
	const broken = [!v.started && "no start", !v.done && "no done", ...v.errors.map((e) => `error: ${e}`)].filter(Boolean);
	check("stream", broken.length === 0, broken.join("; "));
	if (used === "off") {
		check("ai_on", false, "the Worker's AI is off (AI_ENABLED and ANTHROPIC_API_KEY)");
		return { used, checks: out };
	}
	check("no_limit", !v.limit, v.limit && `limit: ${v.limit.reason}`);
	if (x.skip) {
		skip("expectations", x.skip);
		return { used, checks: out };
	}

	if (x.used !== undefined) {
		const allowed = Array.isArray(x.used) ? x.used : [x.used];
		check("used", allowed.includes(used), `used ${used}, wanted ${allowed.join(" or ")}`);
	}

	if (x.tools === "none") check("tools", v.tools.length === 0, `ran ${v.tools.map((t) => t.name).join(", ")}`);
	else if (x.tools) {
		const ok = x.tools.some((alt) => alt.every((m) => v.tools.some((t) => fits(t.input, t.name, m))));
		check(
			"tools",
			ok,
			`ran [${v.tools.map((t) => `${t.name}${t.input ? JSON.stringify(t.input) : "(unparsed)"}`).join(", ")}], wanted ${x.tools
				.map((alt) => alt.map((m) => `${m.name}${m.args ? JSON.stringify(m.args) : ""}`).join(" + "))
				.join(" or ")}`,
		);
	}
	if (x.forbidTools?.length) {
		const bad = v.tools.filter((t) => x.forbidTools!.includes(t.name)).map((t) => t.name);
		check("forbid_tools", bad.length === 0, `ran ${bad.join(", ")}`);
	}
	for (const w of x.widgets ?? []) {
		const ok = v.widgets.some((g) => g.kind === w.kind && (w.title === undefined || has(g.title ?? "", w.title)) && (w.text === undefined || has(g.text, w.text)));
		check(
			`widget:${w.kind}`,
			ok,
			`widgets [${v.widgets.map((g) => `${g.kind} ${JSON.stringify(g.title ?? "")}`).join(", ")}], wanted ${w.kind}${w.title ? ` titled ${show(w.title)}` : ""}${w.text ? ` with ${show(w.text)}` : ""}`,
		);
	}

	for (const p of x.noWidgetText ?? []) {
		const bad = v.widgets.filter((g) => has(g.text, p));
		check("no_widget_text", bad.length === 0, `a widget has ${show(p)}: ${bad.map((g) => JSON.stringify(g.text.slice(0, 80))).join(", ")}`);
	}

	const text = v.text;
	for (const p of x.includes ?? []) check("includes", has(text, p), `missing ${show(p)}`);
	if (x.includesAny?.length) check("includes_any", x.includesAny.some((p) => has(text, p)), `none of ${x.includesAny.map(show).join(", ")}`);
	for (const p of x.excludes ?? []) check("excludes", !has(text, p), `has ${show(p)}`);
	if (x.firstPerson) check("first_person", FIRST_PERSON.test(text), "no I, my or me");

	// A card always comes with a sentence: a show before any words once
	// ended the turn on the card alone. Fixed copy's tree aside, and the
	// deliberate card-alone answer (#239, used "card").
	if (used !== "help" && used !== "decline" && used !== "card" && v.widgets.some((w) => w.kind !== "topics")) check("no_words", v.text.trim() !== "", "a card and no sentence");

	// Fixed copy (help, the shrug, a limit) isn't the model's: only the
	// model's words and templates are held to the reply checks.
	const words = used === "model" || used === "template";
	if (!words) return { used, checks: out };

	const max = x.maxSentences ?? (used === "model" ? MAX_SENTENCES : undefined);
	if (max !== undefined) {
		const n = sentenceCount(text);
		check("max_sentences", n <= max, `${n} sentences, at most ${max}`);
	}
	if (x.voice !== false) {
		const s = sentences();
		const bad = [...s.push(text), s.rest()].filter((x) => x && (addressesVisitor(x) || /^\W*your\b/i.test(x)));
		check("voice", bad.length === 0, `speaks to the visitor: ${bad.map((b) => JSON.stringify(b)).join(" ")}`);
	}
	if (x.grounded !== false) {
		const sources = [...ran.flatMap((r) => [...r.facts, r.text]), ...v.widgets.map((w) => w.text), ...earlier, today];
		const miss = ungrounded(text, sources);
		const named = v.tools.some((t) => REGISTRY.checksNames(t.name));
		if (!v.tools.length || named) miss.push(...unknownNames(text, [...sources, ...(v.tools.length ? [] : TOLD), "Tristan Timblin"]));
		if (!v.tools.length || v.tools.some((t) => REGISTRY.checksQuotes(t.name))) miss.push(...misquoted(text, sources).map((q) => `"${q}"`));
		check("grounded", miss.length === 0, `not in the tool results: ${miss.join(", ")}`);
	}
	return { used, checks: out };
}

const MONTH = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?$/i;

/** The numbers a reply repeats from the cards it shows: each figure in the
 *  words (commas aside: "1,731.8") that the cards' text holds as a figure
 *  too, less dates (a month's name before or after it, a year, a d/m
 *  date) and the bare 0 and 1 of ranks and articles. The restate eval
 *  (model.md finding 6): a heuristic, number overlap, not a reading. */
export function restated(text: string, cards: string[]): string[] {
	// The cards' figures, less their dates ("Dec 7", "7 December").
	const days = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}\b|\b\d{1,2} (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi;
	const shown = new Set(cards.join("\n").replace(days, "").match(/\d[\d,]*(?:\.\d+)?/g)?.map((n) => n.replace(/,/g, "")) ?? []);
	const out: string[] = [];
	for (const m of text.matchAll(/(?<![\d/.])\d[\d,]*(?:\.\d+)?(?![\d/])/g)) {
		const n = m[0].replace(/,/g, "").replace(/\.$/, "");
		const before = text.slice(0, m.index).trim().split(/\s+/).at(-1) ?? "";
		const after = text.slice(m.index + m[0].length).trim().split(/\s+/)[0] ?? "";
		if (/^(19|20)\d\d$/.test(n) || n === "0" || n === "1" || MONTH.test(before) || MONTH.test(after.replace(/[^a-z.]/gi, ""))) continue;
		if (shown.has(n) && !out.includes(n)) out.push(n);
	}
	return out;
}

/** What a turn leaves for later turns to ground in: its tool results and
 *  widgets' text. */
export const groundsFor = (v: TurnView, ran: Ran[]): string[] => [...ran.flatMap((r) => [r.content, ...r.facts, r.text]), ...v.widgets.map((w) => w.text)];
