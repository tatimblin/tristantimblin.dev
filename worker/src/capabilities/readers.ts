// How many people read Tristan's site: GoatCounter's daily visitors, through
// the Data Worker's pageviews tools (src/sources/pageviews.ts). The model
// asks `stats(readers)` and `list(readers)`; its input, `{ view, period,
// limit }`, has three views on generic cards: a count
// (figured as counts.ts figures one, drawn as stat@1, the styled count card),
// the trend (series@1, a line by day, week or month) and the most-read posts (writing@1, the posts card, the reads in the
// month's place). Part of the posts topic, so the opening doesn't change.
//
// Every window ends on the last day counted (the nightly read, yesterday):
// a rolling span counts back from it, a calendar one runs from its first day.

import { z } from "zod";
import { askedBy, defineCapability, none, type None, type ToolContext } from "../core/capability";
import { PERIOD_LABEL, periodRange, type Period as Shared } from "@whois/domain/time";
import { count, shortDate } from "@whois/chat-protocol/format";
import { series, stat, writing } from "@whois/chat-protocol/cards";
import { deltaWords } from "@whois/chat-protocol/cards/tally";
import { MAX_WRITING_ROWS, type WritingRow } from "@whois/chat-protocol/cards/writing";
import type { PageviewsTrend } from "@whois/domain/pageviews-tools";
import { postsIndex } from "../sources/posts";
import { pageviewsTop, pageviewsTrend } from "../sources/pageviews";
import { compared, countFacts, countModel, type Counted } from "./counts";
import { postRow } from "./posts";

const VIEWS = ["count", "trend", "top"] as const;
type View = (typeof VIEWS)[number];
/** The shared periods it answers. */
const PERIODS = ["last_7_days", "last_30_days", "this_month", "this_year", "all_time"] as const satisfies readonly Shared[];
type Period = (typeof PERIODS)[number];

/** Below this a page's reads are noise (src/lib/pageviews.ts MIN_SHOWN): not said. */
const MIN_SHOWN = 10;

const NOTE =
	"GoatCounter's visitors: people counted once a day by its script in a real browser (not bots), so one person on two days counts twice. Read once a day; every window ends on the last day counted.";

const DAY_MS = 864e5;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
const plural = (n: number, one: string, other: string) => `${count(n)} ${n === 1 ? one : other}`;

/** The span a period names, a rolling one ending on the last day counted. */
function spanOf(period: Period, today: string, through: string, first: string) {
	const { from, to } = periodRange(period, today, { end: through });
	const rolling = period === "last_7_days" || period === "last_30_days";
	return { len: rolling ? daysBetween(from!, to) + 1 : 0, from: from ?? first, to, label: PERIOD_LABEL[period], rolling };
}

type Span = ReturnType<typeof spanOf>;

/** A trend's points as the series card takes them: each day, week (its
 *  first day) or month (its 1st). */
const points = (t: PageviewsTrend) => t.series.map((p) => ({ x: "date" in p ? p.date : "week" in p ? p.week : `${p.month}-01`, y: p.visitors }));

type Top = { view: "top"; label: string; rows: (WritingRow & { reads: number })[]; through: string };
type Trend = { view: "trend"; label: string; by: PageviewsTrend["by"]; from: string; through: string; total: number; points: { x: string; y: number }[]; first: string };
type Count = { view: "count" } & Exclude<Counted, None>;
export type ReadersResult = Top | Trend | Count | None;

async function readers(view: View, period: Period, limit: number, ctx: ToolContext): Promise<ReadersResult> {
	// All of it by month: the last day counted, the first, and the all-time total.
	const head = await ctx.load(pageviewsTrend, { days: "all", by: "month" });
	if (!head.through || !head.from) return none("My visitor count is empty right now.", "No card: the Data Worker has no pageviews stored.");
	const { through, from: first } = head;
	const s = spanOf(period, ctx.today, through, first);
	if (s.from > through)
		return none(
			`My visitor count runs through ${shortDate(through)}, so there's nothing for ${s.label} yet.`,
			"No card: the period has no days counted yet.",
			[through],
		);
	if (view === "top") return top(period, limit, through, ctx);
	const days = daysBetween(s.from, through) + 1;
	if (view === "trend") {
		const by = days <= 31 ? "day" : days <= 420 ? "week" : "month";
		const t = period === "all_time" && by === "month" ? head : await ctx.load(pageviewsTrend, { days: period === "all_time" ? "all" : days, by });
		return { view, label: s.label, by, from: t.from ?? s.from, through, total: t.total, points: points(t).slice(-60), first };
	}
	return { view, ...(await tally(period, s, days, through, first, head.total, ctx)) };
}

/** The count over a span, a rolling one compared with the one before. */
async function tally(period: Period, s: Span, days: number, through: string, first: string, allTime: number, ctx: ToolContext): Promise<Exclude<Counted, None>> {
	const { len } = s;
	// A rolling span reads twice its length by day, and splits it.
	const t = period === "all_time" ? null : await ctx.load(pageviewsTrend, { days: len ? len * 2 : days, by: days <= 92 ? "day" : "week" });
	const rows = t?.series.flatMap((p) => ("date" in p ? [{ date: p.date, visitors: p.visitors }] : [])) ?? [];
	const inSpan = rows.filter((r) => r.date >= s.from);
	const value = t ? (len ? inSpan.reduce((n, r) => n + r.visitors, 0) : t.total) : allTime;
	const before = len ? rows.filter((r) => r.date < s.from).reduce((n, r) => n + r.visitors, 0) : null;
	const compare = before !== null ? { label: `the ${len} days before`, value: before, display: count(before), delta: value - before } : undefined;
	const busiest = inSpan.reduce<{ date: string; visitors: number } | null>((b, r) => (!b || r.visitors > b.visitors ? r : b), null);
	const since = s.from < first;
	const partial = !s.rolling && period !== "all_time" && through < s.to;
	const lead =
		period === "all_time"
			? `Since I started counting on ${shortDate(first)},`
			: s.rolling
				? `In the last ${len} days (${shortDate(s.from)} – ${shortDate(through)}),`
				: `${period === "this_month" ? "This month" : "This year"}, through ${shortDate(through)},`;
	return {
		card: {
			metric: "visitors",
			value,
			display: count(value),
			unit: { one: "visitor", other: "visitors" },
			window: { label: s.label, from: since ? first : s.from, to: s.to, through, rolling: s.rolling, partial },
			exact: true,
			...(compare ? { compare } : {}),
			items: [
				...(busiest && busiest.visitors ? [{ label: "busiest day", value: `${shortDate(busiest.date)} (${count(busiest.visitors)})` }] : []),
				...(since && period !== "all_time" ? [{ label: "counted since", value: shortDate(first) }] : []),
			],
			href: "https://tristantimblin.goatcounter.com",
		},
		lead,
		...(compare ? { more: compared(compare) } : {}),
		facts: [s.from, s.to, through, first, value, ...(busiest ? [busiest.date, busiest.visitors] : []), ...(len ? [`${len} days`] : [])],
		note: [NOTE, `The last day counted is ${through}; counting began ${first}.`, ...(partial ? ["The period isn't over: the count is so far."] : [])].join(" "),
	};
}

/** The most-read posts and demos over a span (this month reads as the last
 *  30 days, this year as the last 365: the tool's windows), as posts. */
async function top(period: Period, limit: number, through: string, ctx: ToolContext): Promise<Top | None> {
	const window = ({ last_7_days: "7d", last_30_days: "30d", this_month: "30d", this_year: "365d", all_time: "all" } as const)[period];
	const label = { "7d": "the last 7 days", "30d": "the last 30 days", "365d": "the last 365 days", all: "all time" }[window];
	const [t, posts] = await Promise.all([ctx.load(pageviewsTop, { window, kind: "all", limit: 10 }), ctx.load(postsIndex)]);
	const byUrl = new Map(posts.filter((e) => !e.unlisted).map((e) => [e.url, e]));
	const rows = t.pages
		.flatMap((p) => {
			const e = byUrl.get(p.path);
			return e ? [{ ...postRow(e), lead: p.reads >= MIN_SHOWN ? plural(p.reads, "read", "reads") : "a few reads", reads: p.reads }] : [];
		})
		.slice(0, Math.min(limit, MAX_WRITING_ROWS));
	if (!rows.length) return none(`Nothing's been read in ${label}.`, "No card: no post or demo has a read in the window.", [through]);
	return { view: "top", label, rows, through };
}

/** What the model reads. */
function toModel(r: ReadersResult) {
	if ("none" in r) return countModel(r);
	switch (r.view) {
		case "count":
			return countModel(r);
		case "trend":
			return { by: r.by, from: r.from, through: r.through, total: r.total, points: r.points, note: `${NOTE} Counting began ${r.first}.` };
		case "top":
			return {
				window: r.label,
				through: r.through,
				pages: r.rows.map((x) => ({ title: x.title, reads: x.reads >= MIN_SHOWN ? x.reads : `under ${MIN_SHOWN}` })),
				note: `${NOTE} Reads under ${MIN_SHOWN} are noise: never say them.`,
			};
	}
}

function facts(r: ReadersResult): (string | number)[] {
	if ("none" in r) return r.facts;
	switch (r.view) {
		case "count":
			return countFacts(r);
		case "trend": {
			const peak = busiest(r);
			return [r.from, r.through, r.first, r.total, count(r.total), ...(peak ? [peak.x, peak.y] : [])];
		}
		case "top":
			return [r.through, ...r.rows.flatMap((x) => [x.title, x.href, ...(x.reads >= MIN_SHOWN ? [x.reads] : [])])];
	}
}

/** A trend's grouping as the span gives it (`readers`): what a stored
 *  trend replays as. */
const grouping = (period: Period) => (period === "all_time" ? "month" : period === "this_year" ? "week" : "day");

const busiest = (r: Trend) => r.points.reduce<{ x: string; y: number } | null>((b, p) => (!b || p.y > b.y ? p : b), null);
const unitOf = { day: "a day", week: "a week", month: "a month" } as const;
const peakLabel = (r: Trend, x: string) => (r.by === "month" ? `${x.slice(0, 7)}` : shortDate(x));

function toText(r: ReadersResult): string {
	if ("none" in r) return r.none;
	switch (r.view) {
		case "count": {
			const c = r.card;
			const verb = c.window.partial || r.lead.startsWith("Since") ? "I've had" : "I had";
			return [`${r.lead} ${verb} ${plural(c.value, "visitor", "visitors")}.`, ...(r.more ? [r.more] : [])].join(" ");
		}
		case "trend":
			return `From ${shortDate(r.from)} to ${shortDate(r.through)}, I had ${plural(r.total, "visitor", "visitors")}.`;
		case "top": {
			const [best] = r.rows;
			return `My most read ${r.label === "all time" ? "of all time" : `in ${r.label}`} is ${best!.title}.`;
		}
	}
}

function toWidget(r: ReadersResult) {
	if ("none" in r) return null;
	switch (r.view) {
		case "count": {
			// stat@1, the styled count card (tally@1 is drawn as a skeleton).
			const c = r.card;
			const w = c.window;
			return stat.make({
				name: "pageviews",
				title: `readers · ${w.label}`,
				display: c.display,
				value: c.value,
				unit: c.value === 1 ? "visitor" : "visitors",
				caption: `${shortDate(w.from)} – ${shortDate(w.through)}${w.partial ? ", so far" : ""}`,
				items: [...(c.compare ? [{ label: c.compare.label, value: `${c.compare.display} (${deltaWords(c.compare.delta, count)})` }] : []), ...(c.items ?? [])],
				...(c.href ? { href: c.href } : {}),
			});
		}
		case "trend": {
			const peak = busiest(r);
			return series.make({
				name: "pageviews",
				title: `readers · ${r.label}`,
				headline: { display: count(r.total), unit: r.total === 1 ? "visitor" : "visitors" },
				...(peak && peak.y ? { stats: [{ label: `busiest ${r.by}`, display: `${peakLabel(r, peak.x)} (${count(peak.y)})` }] } : {}),
				series: [{ label: "visitors", sub: unitOf[r.by], points: r.points }],
				mode: "line",
				caption: `${shortDate(r.from)} – ${shortDate(r.through)}`,
			});
		}
		case "top":
			return writing.make({ name: "pageviews", title: `readers · most read, ${r.label}`, rows: r.rows.map(({ reads: _, ...row }) => row) });
	}
}

/** The questions it answers free, offered after each other. */
const QUESTIONS: { label: string; input: { view: View; period: Period; limit: number } }[] = [
	{ label: "how many people read your site in the last 30 days?", input: { view: "count", period: "last_30_days", limit: 3 } },
	{ label: "how's traffic to your site been this year?", input: { view: "trend", period: "this_year", limit: 3 } },
	{ label: "what are your most read posts of all time?", input: { view: "top", period: "all_time", limit: 3 } },
];

export const readersCap = defineCapability({
	name: "readers",
	partOf: "posts",
	topic: "who reads his site",
	hint: "how many people read my site",
	description: "How many people read Tristan's site (GoatCounter visitors a day, since he started counting): a total over a period, the visitors over it as a line, or his most-read posts and demos over it.",
	input: z.object({ view: z.enum(VIEWS).default("count"), period: z.enum(PERIODS).default("last_30_days"), limit: z.number().int().min(1).max(MAX_WRITING_ROWS).default(3) }).strict(),
	// Its views are `stats` (count, trend) and `list` (top).
	tool: false,
	verbs: {
		stats: {
			answers: "visitors to his site: a total, or how traffic's been (a point a day, week or month, as the span fits)",
			example: "how many people read your site this month?",
			takes: { metric: ["visitors"], by: ["total", "day", "week", "month"], period: PERIODS },
			in: ({ by, period }) => ({ view: by === "total" ? ("count" as const) : ("trend" as const), period: (period ?? "last_30_days") as Period }),
			out: (q) => (q.view === "top" ? null : { metric: "visitors", by: q.view === "count" ? "total" : grouping(q.period), period: q.period }),
		},
		list: {
			answers: "his most-read posts and demos",
			example: "what are your most read posts?",
			takes: { sort: ["top"], period: PERIODS },
			in: ({ period, limit }) => ({ view: "top" as const, period: (period ?? "last_30_days") as Period, limit: Math.min(limit ?? 3, MAX_WRITING_ROWS) }),
			out: (q) => (q.view === "top" ? { sort: "top", period: q.period, limit: q.limit } : null),
		},
	},
	trust: "own",
	sources: [pageviewsTrend, pageviewsTop, postsIndex],
	run: async ({ view, period, limit }, ctx): Promise<ReadersResult> => readers(view, period, limit, ctx),
	toModel: (r) => (r ? toModel(r) : null),
	facts: (r) => (r ? facts(r) : []),
	toText: (r) => (r ? toText(r) : "I can't reach my visitor count right now."),
	toWidget: (r) => (r ? toWidget(r) : null),
	suggestions: [],
	templates: [{ id: "readers.ask", parse: askedBy(QUESTIONS) }],
	followups: () => QUESTIONS,
});
