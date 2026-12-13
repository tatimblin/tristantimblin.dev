// A stand-in Data Worker for tests and the evals' stub (worker/evals/stub.ts):
// the same `call(source, tool, input)` as data/src/index.ts, answering with
// made-up but self-consistent data relative to a given today, in the shapes
// the real tools return (tools/data.ts checks them). Never the network.
//
// The made-up life: gym on Tuesday, Wednesday, Thursday and Saturday.

import type { DataService } from "../core/source";

const DAY_MS = 864e5;
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const mondayOf = (date: string) => addDays(date, -((weekday(date) + 6) % 7));

/** Days he trains in the stand-in: Tue, Wed, Thu, Sat. */
const TRAINS = new Set([2, 3, 4, 6]);
/** Planned days: Tuesday to Saturday (data/src/hevy: PLANNED_DAYS). */
const PLANNED = new Set([2, 3, 4, 5, 6]);

function hevyWeeks(today: string, n: number) {
	const through = addDays(today, -1);
	const first = addDays(mondayOf(through), -(n - 1) * 7);
	const weeks = Array.from({ length: n }, (_, i) => {
		const from = addDays(first, i * 7);
		const days = Array.from({ length: 7 }, (_, k) => addDays(from, k)).filter((d) => d <= through);
		const trained = days.filter((d) => TRAINS.has(weekday(d)));
		const planned = days.filter((d) => PLANNED.has(weekday(d)));
		return {
			from,
			to: addDays(from, 6),
			daysElapsed: days.length,
			daysTrained: trained.length,
			workouts: trained.length,
			workSets: trained.length * 18,
			effort: trained.length * 1.5,
			plannedDays: planned.length,
			plannedDaysHit: planned.filter((d) => TRAINS.has(weekday(d))).length,
		};
	});
	return { through, plan: "Tuesday to Saturday", weeks };
}

/** Tools by "source.tool". */
type Tool = (input: Record<string, unknown>, today: string) => unknown;
const TOOLS: Record<string, Tool> = {
	"hevy.weeks": (i, today) => hevyWeeks(today, Number(i.weeks ?? 8)),
};

/** The stand-in, for a today ("YYYY-MM-DD"). A tool it doesn't have
 *  throws, as the real one's BadInput does. `calls` records each call. */
export function dataStub(today: string, calls: { source: string; tool: string; input: Record<string, unknown> }[] = []): DataService {
	return {
		async call(source, tool, input = {}) {
			calls.push({ source, tool, input });
			const t = TOOLS[`${source}.${tool}`];
			if (!t) throw new Error(`no tool ${source}.${tool}`);
			return t(input, today);
		},
	};
}
