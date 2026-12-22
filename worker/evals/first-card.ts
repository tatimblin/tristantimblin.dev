// Time to first card: how long after a question the first widget event
// leaves the Worker, for the open questions (open.ts), through the site's
// own loop: the request handling (src/handler.ts: the session, the budget,
// the signed state), the conversation loop and the tools on the evals' stub
// data, with Claude scripted (each question's best block's call, then the
// words, and with CHAT_SHOW the show of its best blocks). No network and no
// model: what it measures is the Worker's own share of the wait, which is
// what CHAT_SHOW adds to (the offers, the blocks in each result); the
// model's share is the evals' (aptitude's session logs).
//
//   bun worker/evals/first-card.ts [--show] [--repeat 3]
//
// Runs on a branch without show too (the flag is then ignored), for the
// baseline.

import { readFileSync } from "node:fs";
import { localDate } from "@whois/domain/time";
import { handle, type Env } from "../src/handler";
import type { StreamMessage } from "../src/ai/claude";
import { Ledger } from "../src/budget/ledger";
import type { BudgetNamespace } from "../src/budget/gate";
import { memoryStore } from "../test-support/memory-store";
import { memorySessions } from "../test-support/memory-session";
import { stubLive } from "../test-support/data-stub";
import { fakeStream, text, use } from "../test-support/fake-stream";
import { dataLoader, makeData } from "./data";
import { DEFAULT_DATA } from "./run";
import { baseId, OPEN } from "./open";

/** The call that draws each block, as a model makes it. */
const CALLS: Record<string, [string, Record<string, unknown>]> = {
	"rides.total": ["stats", { source: "rides", metric: "miles", by: "total", period: "all_time" }],
	"rides.month": ["stats", { source: "rides", metric: "miles", by: "total", period: "this_month" }],
	"rides.week": ["stats", { source: "rides", metric: "miles", by: "day" }],
	"lifting.lift": ["find", { source: "lifting", query: "bench" }],
	"lifting.progress": ["stats", { source: "lifting", metric: "e1rm", by: "week" }],
	"lifting.lately": ["stats", { source: "lifting", metric: "workouts", by: "day" }],
	"lifting.focus": ["stats", { source: "lifting", metric: "focus", by: "group" }],
	"readers.count": ["stats", { source: "readers", metric: "visitors", by: "total", period: "this_month" }],
	"readers.trend": ["stats", { source: "readers", metric: "visitors", by: "day", period: "last_30_days" }],
	"music.top_artists": ["list", { source: "music", sort: "top_artists", period: "this_year" }],
	"music.top_songs": ["list", { source: "music", sort: "top_songs", period: "this_year" }],
	"music.now": ["now", { source: "music" }],
	"music.late_night": ["list", { source: "music", sort: "late_night" }],
	"code.releases": ["list", { source: "code", sort: "newest" }],
	"code.days": ["stats", { source: "code", metric: "contributions", by: "day" }],
	"code.total": ["stats", { source: "code", metric: "contributions", by: "total", period: "last_30_days" }],
	"code.projects": ["list", { source: "code", sort: "top" }],
	"softball.season": ["stats", { source: "softball", metric: "record", by: "game", period: "this_season" }],
	"softball.record": ["stats", { source: "softball", metric: "record", by: "total", period: "this_season" }],
	"movies.recent": ["list", { source: "movies", sort: "newest" }],
	"movies.next": ["now", { source: "movies" }],
};

const args = process.argv.slice(2);
const val = (flag: string) => {
	const i = args.indexOf(flag);
	return i >= 0 ? args[i + 1] : undefined;
};
const show = args.includes("--show");
const repeat = Number(val("--repeat") ?? 3);

const today = localDate(new Date());
const data = makeData(readFileSync(DEFAULT_DATA, "utf8"), today);
const load = dataLoader(data, stubLive());

/** Claude, scripted for one question: its best blocks' calls (the ones
 *  across sources at once), then the words, with show's ids alongside when
 *  the flag is on. */
function brain(q: (typeof OPEN)[number]): StreamMessage {
	const keys = q.best.filter((k) => CALLS[k]).slice(0, Math.max(1, q.max));
	const calls = keys.map((k, i) => use(CALLS[k]![0], CALLS[k]![1], `toolu_${i}`));
	const words = text("A sentence about it.");
	const steps = q.card && calls.length ? [{ content: calls }, { content: [words, ...(show ? [use("show", { ids: keys.map(baseId) }, "toolu_s")] : [])] }] : [{ content: [words] }];
	return fakeStream(...steps).stream;
}

function budget(): BudgetNamespace {
	const ledger = new Ledger(memoryStore(), 1e12);
	return { getByName: () => ({ reserve: async (id, est) => ledger.reserve(id, est), settle: async (id, a) => ledger.settle(id, a), status: async () => ledger.status() }) };
}

/** Milliseconds from the request to its first widget event, and to its
 *  last (the card the visitor ends with, after a show); null: none. */
async function firstCard(q: (typeof OPEN)[number]): Promise<{ first: number; last: number } | null> {
	const env: Env = { AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-stub", CHAT_SIGNING_KEY: "first-card", BUDGET: budget(), SESSION: memorySessions().ns, ...(show ? { CHAT_SHOW: "true" } : {}) };
	const req = new Request("http://127.0.0.1/ask", { method: "POST", headers: { "content-type": "application/json", origin: "http://127.0.0.1:4321" }, body: JSON.stringify({ q: q.q }) });
	const t0 = performance.now();
	const res = await handle(req, env, { load, connect: () => brain(q), log: () => {} });
	const reader = res.body!.getReader();
	const dec = new TextDecoder();
	let buf = "";
	let first: number | null = null;
	let last = 0;
	let seen = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (value) buf += dec.decode(value, { stream: true });
		const n = buf.split('"type":"widget"').length - 1;
		if (n > seen) {
			seen = n;
			last = performance.now() - t0;
			first ??= last;
		}
		if (done) break;
	}
	return first === null ? null : { first, last };
}

const firsts: number[] = [];
const lasts: number[] = [];
for (let r = 0; r < repeat; r++)
	for (const q of OPEN) {
		const t = await firstCard(q);
		if (t) firsts.push(t.first), lasts.push(t.last);
	}
const pct = (xs: number[], p: number) => Math.round([...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))]! * 10) / 10;
console.log(JSON.stringify({ show, repeat, cards: firsts.length, first: { medianMs: pct(firsts, 50), p90Ms: pct(firsts, 90) }, final: { medianMs: pct(lasts, 50), p90Ms: pct(lasts, 90) } }));
