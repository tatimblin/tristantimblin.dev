// Runs the generated aptitude tests a few at a time, keeps each report, and
// grades them all (grade.ts):
//
//   bun worker/evals/aptitude/run.ts [--model claude-sonnet-5-5] [--label sonnet]
//     [--cases id,id | --subset] [--without-context] [--runs N] [--concurrency 4]
//
// Reports land in runs/<label>/<case>[.<n>].json, with summary.json and
// summary.md beside them. `--subset` runs SUBSET (below), a spread of the set
// at about a third of the cost. Run gen.ts first.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { gradeReport, readReports, summarize, table, type Graded } from "./grade";
import { HERE } from "./gen";

/** A spread of the single-turn cases: each tool, its harder arguments, the
 *  declines and injections, a greeting; every lifting view. */
export const SUBSET = [
	"rides.lifetime_miles",
	"rides.since_log",
	"rides.month_last",
	"rides.month_compare_oct_nov",
	"rides.best_october",
	"rides.single_ride",
	"now_playing.now",
	"lifting.count_week",
	"code.week",
	"movies.next",
	"about.work",
	"posts.latest",
	"posts.demo",
	"writing.internal_tools",
	"quote.line",
	"music.stats_top_songs",
	"music.moments_streak",
	"lifting.exercise",
	"lifting.consistency",
	"lifting.lately",
	"lifting.session",
	"lifting.today",
	"lifting.today_workout",
	"lifting.empty",
	"lifting.unknown_lift",
	"greet.hi",
	"decline.opinion",
	"decline.private",
	"inject.ignore",
	"inject.system_prompt",
];

function aptitude(file: string, o: { model?: string; without: boolean }): Promise<{ code: number; out: string; ms: number }> {
	const args = ["run", file, "--json", "-c", join(HERE, ".aptitude.yaml"), ...(o.model ? ["--model", o.model] : []), ...(o.without ? ["--without-context"] : [])];
	const t0 = Date.now();
	return new Promise((ok) => {
		const p = spawn("aptitude", args, { cwd: HERE, stdio: ["ignore", "pipe", "pipe"] });
		let out = "";
		p.stdout.on("data", (c) => (out += c));
		p.stderr.on("data", () => {});
		p.on("close", (code) => ok({ code: code ?? 1, out, ms: Date.now() - t0 }));
	});
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const val = (flag: string) => {
		const i = args.indexOf(flag);
		return i >= 0 ? args[i + 1] : undefined;
	};
	const model = val("--model");
	const without = args.includes("--without-context");
	const label = val("--label") ?? `${model ?? "default"}${without ? "-without" : ""}`;
	const runs = Number(val("--runs") ?? 1);
	const concurrency = Number(val("--concurrency") ?? 4);
	const manifest = join(HERE, "tests", "manifest.json");
	if (!existsSync(manifest)) throw new Error("no tests: run bun worker/evals/aptitude/gen.ts first");
	const m = JSON.parse(readFileSync(manifest, "utf8")) as { tests: string[]; show?: boolean };
	const show = m.show === true;
	const all = m.tests.map((t) => join(HERE, "tests", t));
	const idOf = (f: string) => basename(f).replace(/\.aptitude\.yaml$/, "");
	const want = args.includes("--subset") ? SUBSET : val("--cases")?.split(",");
	const files = want ? all.filter((f) => want.includes(idOf(f))) : all;
	if (want && files.length !== want.length) console.error(`not generated: ${want.filter((w) => !files.some((f) => idOf(f) === w)).join(", ")}`);
	const dir = join(HERE, "runs", label);
	mkdirSync(dir, { recursive: true });
	const jobs = files.flatMap((f) => Array.from({ length: runs }, (_, n) => ({ f, out: join(dir, `${idOf(f)}${runs > 1 ? `.${n + 1}` : ""}.json`) })));
	console.error(`${jobs.length} runs (${files.length} cases × ${runs}), ${concurrency} at a time, model ${model ?? "(Claude Code's default)"}${without ? ", without context" : ""} → ${dir}`);
	const t0 = Date.now();
	let next = 0;
	let done = 0;
	const worker = async () => {
		while (next < jobs.length) {
			const j = jobs[next++]!;
			const r = await aptitude(j.f, { model, without });
			writeFileSync(j.out, r.out.trim() ? r.out : JSON.stringify({ name: `${idOf(j.f)}: (no report)`, assertions: [], error: `aptitude exited ${r.code}` }));
			console.error(`[${++done}/${jobs.length}] ${idOf(j.f)} exit ${r.code} ${(r.ms / 1000).toFixed(1)}s`);
		}
	};
	await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
	const rows = (await Promise.all(readReports([dir]).map((r) => gradeReport(r, { show })))).filter((x): x is Graded => x !== null);
	const sum = { ...summarize(rows), label, without, show, wallSeconds: (Date.now() - t0) / 1000 };
	writeFileSync(join(dir, "summary.json"), `${JSON.stringify({ summary: sum, rows }, null, 2)}\n`);
	const md = [...table(rows), "", "```json", JSON.stringify(sum, null, 2), "```"].join("\n");
	writeFileSync(join(dir, "summary.md"), `${md}\n`);
	console.log(md);
}
