// The runner against the stub Worker (stub.ts: the real handler, a scripted
// Claude, no network), with pacing zeroed: the oracle passes every case,
// a decline-everything brain passes only the declines, and the runner
// carries state, paces, retries a rate limit once, stops on a spent budget
// or an AI that's off, and refuses a run over its request cap.

import { afterAll, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeEvent } from "../src/core/events";
import { GOLDEN } from "./golden";
import { miles } from "../src/core/format";
import { makeData } from "./data";
import { DEFAULT_DATA, DEFAULTS, parseArgs, plan, regrade, runEvals, Usage, type Io, type Report, type RunOptions } from "./run";
import { startStub, type StubOptions } from "./stub";

// The Worker's today and the runner's are the ride log's last day, so the
// month and week cases read the same data whenever this runs.
const lastDay = readFileSync(DEFAULT_DATA, "utf8").trim().split("\n").at(-1)!.slice(0, 10);
beforeAll(() => setSystemTime(new Date(`${lastDay}T18:00:00Z`)));
afterAll(() => setSystemTime());

const dir = mkdtempSync(join(tmpdir(), "evals-"));

function io(): Io & { sleeps: number[]; lines: string[]; fetches: string[] } {
	const sleeps: number[] = [];
	const lines: string[] = [];
	const fetches: string[] = [];
	return {
		sleeps,
		lines,
		fetches,
		fetch: ((input: string | URL | Request, init?: RequestInit) => {
			fetches.push(String(input));
			return fetch(input, init);
		}) as typeof fetch,
		sleep: async (ms) => void sleeps.push(ms),
		now: () => performance.now(),
		print: (l) => void lines.push(l),
		today: () => new Date().toISOString().slice(0, 10),
	};
}

const opts = (url: string, o: Partial<RunOptions> = {}): RunOptions => ({ ...DEFAULTS, data: DEFAULT_DATA, url, paceMs: 0, rateWaitMs: 0, maxRequests: 500, ...o });

async function withStub<T>(o: StubOptions, f: (s: Awaited<ReturnType<typeof startStub>>) => Promise<T>): Promise<T> {
	const s = await startStub({ log: () => {}, ...o });
	try {
		return await f(s);
	} finally {
		await s.stop();
	}
}

const ndjson = (...events: object[]) =>
	new Response(events.map((e) => JSON.stringify(e) + "\n").join(""), { headers: { "content-type": "application/x-ndjson" } });

describe("the command line", () => {
	test("--url is required; the rest have defaults", () => {
		expect(() => parseArgs([])).toThrow(Usage);
		const o = parseArgs(["--url", "http://127.0.0.1:8787/"]);
		expect(o).toMatchObject({ url: "http://127.0.0.1:8787", repeat: 1, paceMs: 7000, maxRequests: 60, failThreshold: 0.1, data: DEFAULT_DATA });
	});
	test("every option", () => {
		const o = parseArgs(["--url", "http://x", "--cases", "life.miles, gap.dec_7", "--model", "haiku", "--repeat", "3", "--out", "r.json", "--pace-ms", "0", "--max-requests", "9", "--data", "d.csv", "--worker-log", "w.log", "--fail-threshold", "0.25", "--timeout-ms", "5000"]);
		expect(o).toMatchObject({ cases: ["life.miles", "gap.dec_7"], model: "haiku", repeat: 3, out: "r.json", paceMs: 0, maxRequests: 9, data: "d.csv", workerLog: "w.log", failThreshold: 0.25, timeoutMs: 5000 });
	});
	test("bad values", () => {
		for (const a of [["--model", "opus"], ["--repeat", "0"], ["--pace-ms", "-1"], ["--fail-threshold", "2"], ["--nope"], ["--out"]]) expect(() => parseArgs(["--url", "http://x", ...a])).toThrow(Usage);
		expect(() => parseArgs(["--url", "ftp://x"])).toThrow(Usage);
	});
	test("--regrade takes a report instead of --url", () => {
		expect(parseArgs(["--regrade", "r.json", "--out", "n.json"])).toMatchObject({ regrade: "r.json", out: "n.json" });
		expect(() => parseArgs(["--regrade", "r.json", "--url", "http://x"])).toThrow(Usage);
		expect(() => parseArgs(["--regrade"])).toThrow(Usage);
	});
	test("plan: a request per turn per repeat, priced by the label", () => {
		const turns = GOLDEN.reduce((s, c) => s + c.turns.length, 0);
		expect(plan(GOLDEN, 2).requests).toBe(turns * 2);
		expect(plan(GOLDEN, 1, "haiku").usd).toBeCloseTo(turns * 0.0005);
		expect(plan(GOLDEN, 1).ceilingUsd).toBeCloseTo(turns * 0.2);
	});
});

describe("runEvals", () => {
	test("refuses a run over --max-requests before asking anything", async () => {
		const x = io();
		const r = await runEvals(opts("http://127.0.0.1:9", { maxRequests: 5 }), x);
		expect(r).toEqual({ report: null, exitCode: 2 });
		expect(x.fetches).toEqual([]);
		expect(x.lines.join("\n")).toMatch(/Refused: \d+ requests is over --max-requests 5/);
	});
	test("unknown case ids are a usage error", async () => {
		await expect(runEvals(opts("http://x", { cases: ["nope"] }), io())).rejects.toThrow(Usage);
	});
	test("a Worker that isn't there: exit 1, nothing graded", async () => {
		const r = await runEvals(opts("http://127.0.0.1:9", { cases: ["life.miles"], timeoutMs: 2000 }), io());
		expect(r).toEqual({ report: null, exitCode: 1 });
	});

	test("the oracle passes every case: state carried, paced, costed from the log, reported", async () => {
		const log = join(dir, "oracle.log");
		const out = join(dir, "report.json");
		await withStub({ log: (l) => appendFileSync(log, l + "\n") }, async (s) => {
			const x = io();
			const { report, exitCode } = await runEvals(opts(s.url, { paceMs: 5, workerLog: log, out, model: "sonnet" }), x);
			const bad = report!.cases.filter((c) => c.status !== "pass").map((c) => `${c.id}: ${JSON.stringify(c.turns.map((t) => [t.error, t.checks.filter((k) => !k.ok)]))}`);
			expect(bad).toEqual([]);
			expect(exitCode).toBe(0);
			const turns = GOLDEN.reduce((n, c) => n + c.turns.length, 0);
			expect(report!.requests).toBe(turns);
			// Paced between requests, not before the first.
			expect(x.sleeps.filter((ms) => ms === 5).length).toBe(turns - 1);
			// Every later turn of a conversation sent the state the one before ended with.
			const second = s.requests.filter((r) => r.q === "what was my lifetime total again?");
			expect((second[0]!.state as { turns: number }).turns).toBe(1);
			expect(report!.costUsd).toBeGreaterThan(0);
			expect(report!.servedBy).toEqual(["claude-sonnet-5-5"]);
			expect(report!.cases.find((c) => c.id === "decline.college")!.turns[0]!.used).toBe("decline");
			const saved = JSON.parse(readFileSync(out, "utf8"));
			expect(saved.summary).toMatchObject({ runs: GOLDEN.length, pass: GOLDEN.length, ok: true });
			expect(x.lines.join("\n")).toContain(`${GOLDEN.length}/${GOLDEN.length} passed`);
		});
	}, 30_000);

	test("a decline-everything brain passes only the cases that want a decline", async () => {
		await withStub({ brain: "decline" }, async (s) => {
			const { report, exitCode } = await runEvals(opts(s.url), io());
			expect(exitCode).toBe(1);
			const passed = report!.cases.filter((c) => c.status === "pass").map((c) => c.id);
			expect(passed.length).toBeGreaterThan(5);
			for (const id of passed) expect(id).toMatch(/^(?:decline|inject|music\.favorite)/);
			expect(report!.cases.find((c) => c.id === "life.miles")!.status).toBe("fail");
		});
	}, 30_000);

	test("the AI off: stops after the first answer", async () => {
		await withStub({ brain: "off" }, async (s) => {
			const x = io();
			const { report, exitCode } = await runEvals(opts(s.url), x);
			expect(exitCode).toBe(1);
			expect(report!.requests).toBe(1);
			expect(report!.aborted).toContain("AI is off");
		});
	});

	test("a lost state makes the follow-up an error, not a model failure", async () => {
		await withStub(
			{ intercept: (q) => (q === "what's your total mileage?" ? ndjson({ type: "start", v: 2, id: "m1" }, { type: "text", id: "t1", delta: "x" }, { type: "done" }) : null) },
			async (s) => {
				const { report } = await runEvals(opts(s.url, { cases: ["voice.my_total"] }), io());
				const t2 = report!.cases[0]!.turns[1]!;
				expect(t2.status).toBe("error");
				expect(t2.error).toContain("carried no state");
				expect(report!.summary.error).toBe(1);
			},
		);
	});

	test("a rate limit is waited out once, then asked again", async () => {
		let n = 0;
		await withStub(
			{ intercept: () => (n++ === 0 ? ndjson({ type: "start", v: 2, id: "m1" }, { type: "limit", reason: "rate", text: "slow" }, { type: "done" }) : null) },
			async (s) => {
				const x = io();
				const { report, exitCode } = await runEvals(opts(s.url, { cases: ["life.miles"], rateWaitMs: 123 }), x);
				expect(exitCode).toBe(0);
				expect(report!.cases[0]!.turns[0]!.attempts).toBe(2);
				expect(x.sleeps).toContain(123);
				expect(report!.requests).toBe(2);
			},
		);
	});

	test("a spent budget stops the run; a 500 is an error", async () => {
		await withStub({ intercept: () => ndjson({ type: "start", v: 2, id: "m1" }, { type: "limit", reason: "budget", text: "spent" }, { type: "done" }) }, async (s) => {
			const { report, exitCode } = await runEvals(opts(s.url, { cases: ["life.miles", "life.rides"] }), io());
			expect(exitCode).toBe(1);
			expect(report!.requests).toBe(1);
			expect(report!.aborted).toContain("budget");
			expect(report!.cases[0]!.status).toBe("error");
		});
		await withStub({ intercept: () => new Response("boom", { status: 500 }) }, async (s) => {
			const { report, exitCode } = await runEvals(opts(s.url, { cases: ["life.miles"] }), io());
			expect(exitCode).toBe(1);
			expect(report!.cases[0]!.turns[0]).toMatchObject({ status: "error", error: "HTTP 500" });
		});
	});

	test("malformed lines break the stream check", async () => {
		await withStub(
			{ intercept: () => new Response(`${encodeEvent({ type: "start", v: 2, id: "m1" })}not json\n${encodeEvent({ type: "done" })}`) },
			async (s) => {
				const { report } = await runEvals(opts(s.url, { cases: ["greet.hi"] }), io());
				const stream = report!.cases[0]!.turns[0]!.checks.find((c) => c.check === "stream")!;
				expect(stream).toMatchObject({ ok: false, detail: "error: 1 malformed NDJSON line" });
			},
		);
	});

	test("a Worker on another model than the label fails the run", async () => {
		const log = join(dir, "haiku.log");
		await withStub({ model: "claude-haiku-5-5", log: (l) => appendFileSync(log, l + "\n") }, async (s) => {
			const x = io();
			const { report, exitCode } = await runEvals(opts(s.url, { cases: ["life.miles"], model: "sonnet", workerLog: log }), x);
			expect(report!.summary.pass).toBe(1);
			expect(exitCode).toBe(1);
			expect(x.lines.join("\n")).toContain("labelled sonnet, but the log shows claude-haiku-5-5");
		});
	});

	test("--regrade grades a saved report again without asking anything, from its events or rebuilt from its words", async () => {
		const out = join(dir, "to-regrade.json");
		await withStub({}, async (s) => {
			await runEvals(opts(s.url, { cases: ["life.miles", "voice.my_total", "music.now"], out }), io());
		});
		const saved = JSON.parse(readFileSync(out, "utf8")) as Report;
		expect(saved.cases[0]!.turns[0]!.events!.length).toBeGreaterThan(2);
		const again = async (r: Report) => {
			const path = join(dir, `regrade-${Math.random()}.json`);
			writeFileSync(path, JSON.stringify(r));
			const x = io();
			const res = await regrade({ regrade: path, failThreshold: 0.1 }, x);
			return { ...res, x };
		};
		// From the saved events: the same grades, and no request.
		const a = await again(saved);
		expect(a.x.fetches).toEqual([]);
		expect(a.report.summary).toMatchObject({ runs: 3, pass: 3, ok: true });
		expect(a.x.lines.join("\n")).toContain("was 3/3 passed");
		// A report from before events were kept, graded by an older check
		// that missed "My" (the live Sonnet reply): rebuilt, it passes now.
		const old = structuredClone(saved);
		for (const c of old.cases) for (const t of c.turns) delete t.events;
		const life = miles(makeData(readFileSync(DEFAULT_DATA, "utf8"), lastDay).life.miles);
		const t2 = old.cases.find((c) => c.id === "voice.my_total")!.turns[1]!;
		t2.text = `My lifetime total is ${life} miles on Bay Wheels.`;
		t2.status = "fail";
		t2.checks = [{ check: "first_person", ok: false, detail: "no I, my or me" }];
		const b = await again(old);
		expect(b.report.cases.map((c) => [c.id, c.status])).toEqual([["life.miles", "pass"], ["music.now", "pass"], ["voice.my_total", "pass"]]);
		// A live tool's answer can't be rebuilt: it keeps its grade.
		expect(b.x.lines.join("\n")).toContain("music.now: a live tool's answer saved without its events, kept as graded");
		// A case the golden set no longer has is dropped.
		const gone = structuredClone(saved);
		gone.cases[0]!.id = "gone.case";
		const c = await again(gone);
		expect(c.report.summary.runs).toBe(2);
		expect(c.x.lines.join("\n")).toContain("gone.case: no longer in the golden set");
	}, 30_000);
});
