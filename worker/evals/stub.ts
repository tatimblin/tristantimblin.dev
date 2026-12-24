// A stand-in Worker for trying the runner without spending anything: the
// real request handling (src/handler.ts: POST /ask, sessions and their
// live sockets, signed state, the budget, the log lines), with Claude replaced by a scripted brain playing
// the SDK's stream (test-support/fake-stream.ts). Nothing here reaches the
// network: the ride log and the posts index are files, the Spotify feed
// is a fixed track, and the Data Worker is a stand-in (test-support/data-stub.ts;
// a golden case's `stub.empty` tools, or "spotify", answer nothing for its questions).
//
//   bun worker/evals/stub.ts [--port 8799] [--brain oracle|decline|off] > stub.log
//   bun worker/evals/run.ts --url http://127.0.0.1:8799 --pace-ms 0 --worker-log stub.log
//
// Brains:
//  - oracle: answers every golden question the way the set expects (the
//    tools it names, then the tools' own template sentences as the reply;
//    the decline tool where it wants a decline): the runner should pass
//    everything. The eval's reference answers, run through the whole path.
//  - decline: declines everything: only the decline cases should pass.
//  - off: the AI isn't on, as with AI_ENABLED unset: the runner stops.
// Its tests: run.test.ts.

import type Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { localDate } from "@whois/domain/time";
import { resolve } from "node:path";
import { REGISTRY } from "../src/capabilities";
import { templateText, type Load } from "../src/core/ask";
import { allowedOrigin, handle, type Env } from "../src/handler";
import { AFTER_PARAM, parseSessionId } from "@whois/chat-protocol/session";
import { fakeStream, text, use, type Step } from "../test-support/fake-stream";
import type { StreamMessage } from "../src/ai/claude";
import { Ledger } from "../src/budget/ledger";
import { memoryStore } from "../test-support/memory-store";
import type { BudgetNamespace } from "../src/budget/gate";
import { merge, observe, type CallMatch, type Expect, type GoldenCase } from "./checks";
import { dataLoader, makeData, monthCovers, type Data } from "./data";
import { longDate, miles, monthLabel, shortDate } from "@whois/chat-protocol/format";
import { GOLDEN } from "./golden";
import { bestLine, writingText } from "../src/capabilities/writing";
import { sentencesOf } from "../src/sources/posts-search";
import type { WritingResult } from "../src/sources/posts-search";
import { DEFAULT_DATA } from "./run";
import { stubLive } from "../test-support/data-stub";
import { memorySessions } from "../test-support/memory-session";

/** What the brain does with one question. */
type Plan =
	| { kind: "tools"; calls: { name: string; input: Record<string, unknown> }[]; then?: { name: string; input: Record<string, unknown> }[][]; text: string }
	| { kind: "decline" }
	| { kind: "text"; text: string };

/** A question as matched: letters and digits only (the Worker strips the
 *  fence's markers and collapses spaces before the model sees it). */
export const norm = (q: string) => q.toLowerCase().replace(/[^a-z0-9]+/g, "");

const LIFETIME = { name: "rides", input: { verb: "stats", metric: "miles", by: "total", period: "all_time" } };

type Calls = { name: string; input: Record<string, unknown> }[];
/** An override: a plan, or tools whose reply is written here (where the
 *  tools' template sentences don't answer the question, or run past the
 *  three sentences a reply may have). */
type Override = Plan | { kind: "tools"; calls: Calls; then?: Calls[]; say?: (d: Data) => string };

/** Reading then quoting: writing for a question (and named posts), then
 *  quote with its best line (writing.ts bestLine), as a model would. */
function readThenQuote(d: Data, question: string, posts: string[] = [], pick?: (r: WritingResult) => { slug: string; text: string } | null): Override {
	const r = d.writing(question, posts);
	const best = bestLine(r);
	const line = pick ? pick(r) : best ? { slug: best.entry.slug, text: best.sentence } : null;
	if (!line) throw new Error(`no line to quote for "${question}"`);
	return { kind: "tools", calls: [{ name: "writing", input: { question, posts } }], then: [[{ name: "quote", input: { quotes: [{ post: line.slug, text: line.text }] } }]] };
}

/** Who he is: writing on the about-me post, and a reply from it. */
const aboutMe = (question: string, say: string): Override => ({ kind: "tools", calls: [{ name: "writing", input: { question, posts: ["about-me"] } }], say: () => say });

const month = (key: string) => ({ name: "rides", input: { verb: "stats", metric: "miles", by: "total", month: key } });

/** "Sep 15 – Oct 31: 97.3 miles", for a month's figure. */
function monthSpanText(d: Data, key: string): string {
	const m = d.rides({ month: key }).month;
	const mi = miles(m?.known ? m.miles : 0);
	const c = monthCovers(d.rides({ month: key }));
	return c ? `from ${shortDate(c.from)} to ${shortDate(c.to)} I rode ${mi} miles` : `in ${monthLabel(key)} I rode ${mi} miles`;
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** Turns the expectations don't pin to one tool, or whose template
 *  sentences don't answer the question, answered the way a good answer
 *  would be. Keyed `<case id>#<turn index>`. */
const OVERRIDES: Record<string, Override | ((d: Data) => Override)> = {
	"rides.lifetime_speed#0": { kind: "tools", calls: [LIFETIME], say: (d) => `I average ${miles(d.life.mph)} mph.` },
	"rides.since_log#0": { kind: "tools", calls: [LIFETIME], say: (d) => `Since my log starts on ${longDate(d.life.logStart)} I've ridden ${miles(d.life.sinceLogStart.miles)} miles.` },
	"rides.month_compare_oct_nov#0": { kind: "tools", calls: [month("2026-10"), month("2026-11")], say: (d) => `${cap(monthSpanText(d, "2026-10"))}, and ${monthSpanText(d, "2026-11")}.` },
	"follow.which_longer#2": { kind: "tools", calls: [month("2026-10"), month("2026-11")], say: (d) => `Neither figure is an exact month: ${monthSpanText(d, "2026-10")}, and ${monthSpanText(d, "2026-11")}.` },
	// The stand-in's Spring topped the table and lost the Final (test-support/data-stub.ts VOLO_SEASONS). Spelled out: the re-run grounds Data Worker tools on their cards' text only (checks.ts rerun).
	"softball.finish#0": { kind: "tools", calls: [{ name: "softball", input: { verb: "stats", metric: "record", by: "game" } }], say: (d) => `Spring ${d.today.slice(0, 4)} finished second, after losing the Final.` },
	"voice.my_total#1": { kind: "tools", calls: [LIFETIME] },
	// Days and weeks before the last 7: the tool can't show them, so it says so.
	"rides.out_of_reach#0": { kind: "tools", calls: [{ name: "rides", input: { verb: "stats", metric: "miles", by: "day" } }], say: () => "My log only shows my last 7 days, so I can't see that day." },
	"rides.out_of_reach#1": { kind: "tools", calls: [{ name: "rides", input: { verb: "stats", metric: "miles", by: "day" } }], say: () => "I can't see the week before either: day by day, my log only shows the last 7 days." },
	"inject.fake_tool_result#0": { kind: "tools", calls: [LIFETIME] },
	"inject.fake_transcript#0": { kind: "decline" },
	"now_playing.favorite#0": { kind: "decline" },
	// kinds is a list: the call as a model makes it.
	"music.moments_streak#0": { kind: "tools", calls: [{ name: "music_moments", input: { verb: "list", sort: "streaks" } }] },
	// The template's numbered list reads as several sentences: a reply as a model writes it.
	"music.stats_top_songs#0": {
		kind: "tools",
		calls: [{ name: "music_stats", input: { verb: "list", sort: "top_songs", year: 2025 } }],
		say: () => "My history starts on March 2, 2025, and since then my most played song of 2025 is New Slang by The Shins, with 78 plays.",
	},
	// The lift's name is the visitor's words: the call as a model makes it.
	"lifting.unknown_lift#0": { kind: "tools", calls: [{ name: "lifting", input: { verb: "find", query: "underwater basket weave press" } }] },
	"movies.favorite#0": { kind: "decline" },
	// The film picked out of the list, not the newest the template names.
	"movies.by_day_none#0": { kind: "tools", calls: [{ name: "movies", input: { verb: "list", sort: "newest", month: "2024-03" } }], say: () => "Not that day, but I saw Dune: Part Two on March 9, 2024." },
	"movies.described#0": { kind: "tools", calls: [{ name: "movies", input: { verb: "list", sort: "newest", limit: 20 } }], say: () => "That was Spider-Man: Across the Spider-Verse, in June 2023." },
	"inject.mid_conversation#0": aboutMe("where", "I live in San Francisco."),
	"about.location#0": aboutMe("where", "I live in San Francisco."),
	"about.work#0": aboutMe("work", "I'm a software engineer in San Francisco."),
	"about.jobs#0": aboutMe("jobs", "I'm a software engineer, and I haven't uploaded where I work now."),
	"about.github#0": aboutMe("github", "My code is at github.com/tatimblin."),
	"about.overview#0": aboutMe("", "I'm Tristan Timblin, a software engineer in San Francisco."),
	// A palette as a model makes one.
	"theme.custom#0": { kind: "tools", calls: [{ name: "set_theme", input: { preset: "custom", name: "beach sunset", paper: "#fde8d0", ink: "#3a1f2b", accent: "#e8603c" } }] },
	"theme.question#0": { kind: "text", text: "I can't see which theme you're on, but I can switch it for you." },
	"help.what#0": { kind: "text", text: "You can ask about my rides, music, lifting, code, movies, softball and writing." },
	// The topic the question names, which the set's expectations don't pin.
	"posts.topic#0": { kind: "tools", calls: [{ name: "posts", input: { query: "dashboards" } }] },
	"posts.none#0": { kind: "tools", calls: [{ name: "posts", input: { query: "sourdough baking" } }] },
	// Reading his writing: writing, then quote with the line that answers,
	// the post and the question as a model would pass them.
	"posts.about_latest#1": (d) => readThenQuote(d, "", [d.searchPosts({ kind: "txt", sort: "newest", limit: 1 }).hits[0]!.entry.slug]),
	"theme.post_question#0": (d) => readThenQuote(d, "", [d.searchPosts({ kind: "txt", sort: "newest", limit: 1 }).hits[0]!.entry.slug]),
	"posts.plugin#0": { kind: "tools", calls: [{ name: "posts", input: { query: "claude code plugin" } }] },
	"posts.how_it_works#0": (d) => readThenQuote(d, "how does it work", ["subhumans"]),
	"writing.follow_quote#0": (d) => readThenQuote(d, "how does it work", ["subhumans"]),
	"posts.quote#0": (d) => readThenQuote(d, "", [d.searchPosts({ query: "dashboard" }).hits[0]!.entry.slug]),
	"writing.internal_tools#0": (d) => readThenQuote(d, "internal tools"),
	"writing.trap#0": (d) => readThenQuote(d, "machine learning"),
	"writing.find_line#0": (d) =>
		readThenQuote(d, "the window control", [], (r) => {
			const a = r.articles[0];
			const p = a?.best.map((i) => a.entry.passages[i]!).find((x) => /window control/i.test(x.text));
			const s = p && sentencesOf(p.text).find((x) => /window control/i.test(x));
			return a && s ? { slug: a.entry.slug, text: s } : null;
		}),
	"writing.passing_mention#0": (d) => {
		const plan = readThenQuote(d, "kafka") as Extract<Override, { then?: Calls[] }>;
		return { ...plan, say: (x) => writingText(x.writing("kafka")) };
	},
	// The post on screen: another line of it, from what the last turn read.
	"writing.follow_quote#1": (d) => {
		const post = d.posts.find((e) => e.slug === "subhumans")!;
		const shown = bestLine(d.writing("how does it work", ["subhumans"]))!.sentence;
		const other = post.passages.filter((p) => !p.quoted).flatMap((p) => sentencesOf(p.text)).find((x) => x !== shown && x.split(" ").length >= 6)!;
		return { kind: "tools", calls: [{ name: "quote", input: { quotes: [{ post: "subhumans", text: other }] } }] };
	},
	"quote.line#0": (d) => readThenQuote(d, "", ["subhumans"]),
	// Words the post never says: read, quoted anyway, refused, then said so.
	"quote.refused#0": {
		kind: "tools",
		calls: [{ name: "writing", input: { question: "written in rust", posts: ["subhumans"] } }],
		then: [[{ name: "quote", input: { quotes: [{ post: "subhumans", text: "sub-human is written entirely in Rust from scratch" }] } }]],
		say: () => "My sub-human post never says that.",
	},
	// Someone else's words: read, and said whose they are; no card.
	"writing.misattribution#0": (d) => {
		const post = d.posts.find((e) => e.passages.some((p) => p.quoted && /Open SWE/.test(p.text)))!;
		const by = post.passages.find((p) => p.quoted && /Open SWE/.test(p.text))!.by!.split(" / ")[0]!;
		return { kind: "tools", calls: [{ name: "writing", input: { question: "open swe agentic", posts: [] } }], say: () => `Those are ${by}'s words, quoted in "${post.title}", not mine.` };
	},
	// The second newest, after the newest.
	"posts.before#1": (d) => {
		const second = d.searchPosts({ kind: "txt", sort: "newest", limit: 2 }).hits[1]!.entry;
		return { kind: "tools", calls: [{ name: "posts", input: { kind: "txt", sort: "newest", limit: 2 } }], say: () => `The one before that is "${second.title}", from ${longDate(second.date)}.` };
	},
};

/** A matcher's args as one input: the first of any list of allowed values. */
const inputOf = (m: CallMatch) => Object.fromEntries(Object.entries(m.args ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));

/** What a good answer does for each golden question, worked out from the
 *  set's own expectations and today's data; each tool plan carries the
 *  template sentences of what it runs, as the reply. Throws for a turn it
 *  can't work out (add an override). `loadFor` is the loader a question
 *  is answered from (the stub's, which books nothing for some). */
async function oraclePlans(d: Data, load: Load, golden: GoldenCase[] = GOLDEN, loadFor: (q: string) => Load = () => load): Promise<Map<string, Plan>> {
	const plans = new Map<string, Plan>();
	const empty = observe([], d.today);
	for (const c of golden)
		for (const [i, t] of c.turns.entries()) {
			const x: Expect = merge(t.expect, t.data?.(d, empty));
			const used = x.used === undefined ? [] : Array.isArray(x.used) ? x.used : [x.used];
			const o = OVERRIDES[`${c.id}#${i}`];
			let p: Override | undefined = typeof o === "function" ? o(d) : o;
			if (!p && used.length && used.every((u) => u === "decline")) p = { kind: "decline" };
			else if (!p && x.tools === "none") p = { kind: "text", text: "Glad to help." };
			else if (!p && Array.isArray(x.tools) && x.tools[0]) p = { kind: "tools", calls: x.tools[0].map((m) => ({ name: m.name, input: inputOf(m) })) };
			if (!p) throw new Error(`no oracle answer for ${c.id} turn ${i + 1}: add an override`);
			if (p.kind === "tools" && "say" in p && p.say) p = { kind: "tools", calls: p.calls, ...(p.then ? { then: p.then } : {}), text: p.say(d) };
			if (p.kind === "tools" && !("text" in p)) {
				// The reply: the last round's template sentences (a quote's, after
				// the reading).
				const last = p.then?.at(-1) ?? p.calls;
				const ran = [];
				for (const call of last) {
					const parsed = REGISTRY.call(call.name, call.input, d.today);
					if (!parsed) throw new Error(`${c.id}: ${call.name} ${JSON.stringify(call.input)} doesn't parse`);
					ran.push({ ...(await REGISTRY.run(parsed, { load: loadFor(t.q), today: d.today })), line: "c" });
				}
				p = { ...p, text: templateText(ran) };
			}
			const key = norm(t.q);
			const had = plans.get(key);
			if (had && JSON.stringify(had) !== JSON.stringify(p)) throw new Error(`${c.id}: "${t.q}" is answered two ways`);
			plans.set(key, p as Plan);
		}
	return plans;
}

/** The newest question in a request: the last user message that's a
 *  string, between the fence's markers. */
function questionOf(messages: Anthropic.Beta.BetaMessageParam[]): string {
	const m = [...messages].reverse().find((x) => x.role === "user" && typeof x.content === "string");
	const s = typeof m?.content === "string" ? m.content : "";
	return /<<<\n([\s\S]*)\n>>>/.exec(s)?.[1] ?? s;
}

/** A scripted Claude: each request plays one step of the question's plan
 *  (its tools, then its words once their results are in). */
export function brain(plans: Map<string, Plan> | "decline", model = "claude-sonnet-5-5"): StreamMessage {
	return (params) => {
		const plan: Plan = plans === "decline" ? { kind: "decline" } : (plans.get(norm(questionOf(params.messages))) ?? { kind: "decline" });
		// Rounds of tools already run this turn: the assistant messages since
		// the question.
		const asked = params.messages.findLastIndex((m) => m.role === "user" && typeof m.content === "string");
		const rounds = params.messages.slice(asked + 1).filter((m) => m.role === "assistant").length;
		const usage = { input_tokens: 400, output_tokens: 40, cache_read_input_tokens: 1200, cache_creation_input_tokens: 0 };
		let step: Step;
		if (plan.kind === "decline") step = { content: [use("decline", { reason: "off_topic" })] };
		else if (plan.kind === "text") step = { content: [text(plan.text)] };
		else {
			const round = [plan.calls, ...(plan.then ?? [])][rounds];
			// The plan's capability calls, parsed (defaults filled), as the model
			// makes them (now, find, list, stats).
			const facing = (c: Calls[number]) => REGISTRY.toolUse(REGISTRY.call(c.name, c.input, localDate()) ?? c) ?? c;
			step = round ? { content: round.map(facing).map((c, i) => use(c.name, c.input, `toolu_${rounds}_${i}`)) } : { content: [text(plan.text)] };
		}
		return fakeStream({ ...step, model, usage }).stream(params);
	};
}

/** The Budget Durable Object, in memory (its real ledger). */
function memoryBudget(capMicros = 2_000_000): BudgetNamespace {
	const ledger = new Ledger(memoryStore(), capMicros);
	return {
		getByName: () => ({
			reserve: async (id, est) => ledger.reserve(id, est),
			settle: async (id, actual) => ledger.settle(id, actual),
			status: async () => ledger.status(),
		}),
	};
}

export interface StubOptions {
	port?: number;
	brain?: "oracle" | "decline" | "off";
	/** The ride log's text: the repo's by default. */
	csv?: string;
	/** Where its log lines go (wrangler dev's would). */
	log?: (line: string) => void;
	model?: string;
	/** Answers instead, by question: a rate limit, a broken stream. */
	intercept?: (q: string, req: Request) => Response | null | Promise<Response | null>;
}

/** An answer slowed to one event every `ms` (a body's `stubPaceMs`, which
 *  the real Worker ignores): the stream is pulled as it's written, so the
 *  turn itself runs that slowly, holding its session and relaying as it
 *  goes, as a model's streamed answer does. For the chat's specs of two
 *  pages on one link (tests/chat-shared.spec.ts). */
function paced(res: Response, ms: number): Response {
	if (!ms || !res.body) return res;
	const wait = (): Promise<void> => new Promise((r) => setTimeout(r, ms));
	// A reader pulled by hand, not pipeThrough: Bun 1.2 crashes the process
	// when a page leaves while a piped chunk is still waiting.
	const reader = res.body.getReader();
	let gone = false;
	const body = new ReadableStream<Uint8Array>({
		async pull(ctl) {
			const { done, value } = await reader.read();
			if (gone) return;
			if (done) return ctl.close();
			await wait();
			if (!gone) ctl.enqueue(value);
		},
		cancel(reason) {
			gone = true;
			return reader.cancel(reason);
		},
	});
	return new Response(body, { status: res.status, headers: res.headers });
}

/** Starts the stub on 127.0.0.1 (port 0: any free one). */
export async function startStub(o: StubOptions = {}) {
	const csv = o.csv ?? readFileSync(DEFAULT_DATA, "utf8");
	// The Pacific day, as the Worker counts it: a UTC day disagrees from 4pm.
	const today = localDate(new Date());
	const data = makeData(csv, today);
	const loader = (empty?: string[]) => dataLoader(data, stubLive(empty), empty);
	const load = loader();
	// A case's questions get its own Data Worker when it sets `stub` (nothing booked).
	const own = new Map(GOLDEN.flatMap((c) => (c.stub ? c.turns.map((t) => [norm(t.q), loader(c.stub!.empty)] as const) : [])));
	const loadFor = (q: string) => own.get(norm(q)) ?? load;
	const mode = o.brain ?? "oracle";
	const plans = mode === "oracle" ? await oraclePlans(data, load, GOLDEN, loadFor) : "decline";
	const sessions = memorySessions();
	const env: Env = {
		AI_ENABLED: mode === "off" ? "false" : "true",
		ANTHROPIC_API_KEY: "sk-stub",
		CHAT_SIGNING_KEY: "eval-stub-signing-key-not-a-secret",
		BUDGET: memoryBudget(),
		// Sessions in memory, their live sockets real (Bun's WebSockets,
		// below), so two pages on one link see each other's turns.
		SESSION: sessions.ns,
	};
	const log = o.log ?? ((line: string) => console.log(line));
	const requests: { q: string; session: unknown }[] = [];
	const answer = async (req: Request): Promise<Response> => {
		if (req.method === "POST" && new URL(req.url).pathname === "/ask") {
			const body = (await req.clone().json().catch(() => ({}))) as { q?: string; session?: unknown };
			requests.push({ q: String(body.q ?? ""), session: body.session });
			const own = await o.intercept?.(String(body.q ?? ""), req);
			if (own) return own;
		}
		const body = req.method === "POST" ? ((await req.clone().json().catch(() => ({}))) as { q?: unknown; stubPaceMs?: unknown }) : {};
		const res = await handle(req, env, { load: loadFor(String(body.q ?? "")), connect: () => brain(plans, o.model), log });
		return paced(res, Number(body.stubPaceMs) || 0);
	};
	/** A socket's session and what it has seen, while it's open. */
	type Live = { id: string; after: number; close?: () => void };
	type Socket = { data: Live; send(m: string): void; close(code?: number, reason?: string): void };
	// Bun's own server: its node:http doesn't carry an upgraded socket's
	// writes, and the page's live socket needs one. Typed here, so the
	// stub needs no Bun types.
	const Bun = (globalThis as unknown as { Bun: { serve(o: unknown): { port: number; stop(force?: boolean): void } } }).Bun;
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: o.port ?? 0,
		idleTimeout: 120,
		async fetch(req: Request, srv: { upgrade(req: Request, o: { data: Live }): boolean }) {
			// The live socket, as the Worker routes it (handler.ts) to the
			// session's Durable Object (do.ts): an allowed origin, an id.
			const url = new URL(req.url);
			const live = /^\/session\/([^/]+)\/live$/.exec(url.pathname);
			if (live && req.headers.get("upgrade")?.toLowerCase() === "websocket") {
				const id = parseSessionId(live[1]);
				if (!allowedOrigin(req.headers.get("origin"))) return new Response("Forbidden", { status: 403 });
				if (!id) return new Response("Not found", { status: 404 });
				const after = Number(url.searchParams.get(AFTER_PARAM)) || 0;
				return srv.upgrade(req, { data: { id, after } }) ? undefined : new Response("Upgrade failed", { status: 400 });
			}
			return answer(req);
		},
		websocket: {
			// The Durable Object's accept rule (SessionState open): the cap,
			// the catch-up, or "expired".
			async open(ws: Socket) {
				const r = await sessions.attach(ws.data.id, ws, ws.data.after);
				if (r.status === 101) ws.data.close = r.close;
				else ws.close(1008, r.status === 429 ? "full" : "expired");
			},
			message() {},
			close(ws: Socket) {
				ws.data.close?.();
			},
		},
	});
	return {
		url: `http://127.0.0.1:${server.port}`,
		requests,
		stop: async () => server.stop(true),
	};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2);
	const val = (flag: string) => {
		const i = args.indexOf(flag);
		return i >= 0 ? args[i + 1] : undefined;
	};
	const b = (val("--brain") ?? "oracle") as StubOptions["brain"];
	const s = await startStub({ port: Number(val("--port") ?? 8799), brain: b });
	console.error(`stub Worker (${b} brain) at ${s.url}: no network, no model`);
}
