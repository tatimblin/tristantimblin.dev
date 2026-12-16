import { afterEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { HevyLatest, HevyWeeks } from "@whois/domain/hevy";
import { addDays } from "@whois/domain/time";
import { type AnySet, localDate, summarise, windowStart } from "./rules";
import { testDB } from "../db.test-helper";
import { BadInput, type Env } from "../source";
import { client, type HevyTemplate, type HevyWorkout } from "./api";
import { collect, collectRecent, RECENT } from "./collect";
import { snapshot } from "./read";
import { hevyLatest, hevyMuscles, hevyStatus, hevyWeeks } from "./tools";

// The Worker entry imports cloudflare:workers, which bun doesn't have.
mock.module("cloudflare:workers", () => ({
	WorkerEntrypoint: class {
		env: unknown;
		constructor(_ctx: unknown, env: unknown) {
			this.env = env;
		}
	},
}));
const { default: Data } = await import("../index");

afterEach(() => setSystemTime());

// Friday 2026-12-04, 12:00 Pacific: the card ends Thursday the 3rd.
const NOW = Date.parse("2026-12-04T20:00:00Z") / 1000;
const CTX = { now: NOW };
const TODAY = "2026-12-04";

const TEMPLATES: HevyTemplate[] = [
	{ id: "BENCH", title: "Bench Press", type: "weight_reps", primary_muscle_group: "chest", secondary_muscle_groups: ["triceps", "shoulders"] },
	{ id: "CURL", title: "Bicep Curl", type: "weight_reps", primary_muscle_group: "biceps", secondary_muscle_groups: [] },
	{ id: "PLANK", title: "Plank", type: "duration", primary_muscle_group: "abdominals", secondary_muscle_groups: [] },
	{ id: "MISC", title: "Misc", type: "weight_reps", primary_muscle_group: "other", secondary_muscle_groups: [] },
];
const USER = { id: "secret-user-id", username: "me", url: "https://hevy.com/user/me", weight_unit: "lbs" };

const set = (weight_kg: number | null, reps: number | null, type = "normal", duration_seconds: number | null = null) => ({
	type,
	weight_kg,
	reps,
	duration_seconds,
	distance_meters: null,
	rpe: null,
});

/** Tuesday, Thursday and Saturday from June to the day before the fetch, at
 *  6 PM Pacific, getting stronger; a deleted custom exercise ("GONE") now and
 *  then. Newest first, as Hevy pages them. */
function history(): HevyWorkout[] {
	const out: HevyWorkout[] = [];
	for (let d = "2026-06-02", i = 0; d < TODAY; d = addDays(d, 1)) {
		if (![2, 4, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) continue;
		i++;
		out.push({
			id: `w${d}`,
			title: `Workout ${i}`,
			start_time: `${addDays(d, 1)}T01:00:00+00:00`,
			end_time: `${addDays(d, 1)}T02:00:00+00:00`,
			updated_at: `${addDays(d, 1)}T02:00:00.000Z`,
			exercises: [
				{ index: 0, title: "Bench Press", exercise_template_id: "BENCH", sets: [set(40, 10, "warmup"), set(60 + (i % 7), 8), set(60 + (i % 5), 6 + (i % 4))] },
				{ index: 1, title: "Bicep Curl", exercise_template_id: "CURL", sets: [set(12 + (i % 3), 12), set(14, 10)] },
				...(i % 2 ? [{ index: 2, title: "Plank", exercise_template_id: "PLANK", sets: [set(null, null, "normal", 30 + (i % 6) * 10)] }] : []),
				...(i % 9 === 0 ? [{ index: 3, title: "Old Thing", exercise_template_id: "GONE", sets: [set(20, 10)] }] : []),
				{ index: 4, title: "Misc", exercise_template_id: "MISC", sets: [set(5, 5)] },
			],
		});
	}
	return out.reverse();
}

/** A Hevy that holds `workouts`, behind a fetch that only answers GETs. */
function fakeHevy(workouts: HevyWorkout[], opts: { count?: number; throttle?: number } = {}) {
	const h = { workouts, calls: [] as string[], throttle: opts.throttle ?? 0, count: opts.count };
	const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
	const f = (async (input: string, init?: RequestInit) => {
		if ((init?.method ?? "GET") !== "GET") throw new Error("not a GET");
		const url = new URL(input);
		const path = url.pathname.replace("/v1", "");
		h.calls.push(path);
		if (h.throttle > 0) {
			h.throttle--;
			return json({ error: "slow down" }, 429, { "retry-after": "1" });
		}
		if (path === "/workouts/count") return json({ workout_count: h.count ?? h.workouts.length });
		if (path === "/user/info") return json({ data: USER });
		if (path === "/workouts") {
			const page = Number(url.searchParams.get("page"));
			const size = Number(url.searchParams.get("pageSize"));
			return json({ page, page_count: Math.ceil(h.workouts.length / size), workouts: h.workouts.slice((page - 1) * size, page * size) });
		}
		const t = path.match(/^\/exercise_templates\/(.+)$/);
		const found = t && TEMPLATES.find((x) => x.id === t[1]);
		if (found) return json({ ...found, equipment: "barbell", is_custom: false });
		return json({ error: "not found" }, 404);
	}) as typeof fetch;
	return Object.assign(h, { client: () => client("key", f, async () => {}) });
}

/** What rules.ts makes of the same Hevy: the window's workouts,
 *  their templates, and every set as /exercise_history would answer it. */
function expected(workouts: HevyWorkout[], today = TODAY) {
	const since = windowStart(today);
	const hist = new Map<string, AnySet[]>();
	for (const w of workouts)
		for (const e of w.exercises ?? [])
			for (const s of e.sets ?? []) hist.set(e.exercise_template_id, [...(hist.get(e.exercise_template_id) ?? []), { ...s, type: undefined, set_type: s.type }]);
	return summarise({
		workouts: workouts.filter((w) => localDate(w.start_time) >= since),
		templates: new Map(TEMPLATES.map((t) => [t.id, t])),
		today,
		user: USER,
		history: hist,
	});
}

const count = async (db: ReturnType<typeof testDB>, table: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;

describe("collect", () => {
	test("the first run reads every workout, and the snapshot is what summarise() makes of them", async () => {
		const db = testDB();
		const all = history();
		const hevy = fakeHevy(all);
		const r = await collect(db, hevy.client(), NOW);
		expect(r).toMatchObject({ workouts: all.length, full: true, deleted: 0, templates: 4 });
		expect(hevy.calls.filter((c) => c === "/workouts")).toHaveLength(Math.ceil(all.length / 10));
		expect(await count(db, "hevy_workouts")).toBe(all.length);
		expect(await count(db, "hevy_sets")).toBe(all.flatMap((w) => w.exercises!.flatMap((e) => e.sets!)).length);
		expect(await count(db, "hevy_templates")).toBe(4); // not GONE
		expect(await snapshot(db, NOW)).toEqual(expected(all));
	});

	test("later runs read only the window, and its edits and deletions land", async () => {
		const db = testDB();
		const all = history();
		await collect(db, fakeHevy(all).client(), NOW);

		// Edit Tuesday's workout (one set fewer, heavier) and delete Thursday's.
		const edited = all
			.filter((w) => w.id !== "w2026-12-03")
			.map((w) => (w.id === "w2026-12-01" ? { ...w, exercises: [{ index: 0, exercise_template_id: "BENCH", sets: [set(100, 3)] }] } : w));
		const hevy = fakeHevy(edited);
		const r = await collect(db, hevy.client(), NOW);
		expect(r).toMatchObject({ full: false, deleted: 1 });
		expect(hevy.calls.filter((c) => c === "/workouts").length).toBeLessThan(Math.ceil(edited.length / 10));
		expect(await count(db, "hevy_workouts")).toBe(edited.length);
		const sets = await db.prepare("SELECT weight_kg, reps FROM hevy_sets WHERE workout_id = 'w2026-12-01'").all();
		expect(sets.results).toEqual([{ weight_kg: 100, reps: 3 }]);
		expect(await count(db, "hevy_sets WHERE workout_id = 'w2026-12-03'")).toBe(0);
		expect(await snapshot(db, NOW)).toEqual(expected(edited));
	});

	test("a workout deleted before the window is caught by the count, and everything is read again", async () => {
		const db = testDB();
		const all = history();
		await collect(db, fakeHevy(all).client(), NOW);
		const fewer = all.filter((w) => w.id !== "w2026-06-04");
		const r = await collect(db, fakeHevy(fewer).client(), NOW);
		expect(r).toMatchObject({ full: true, deleted: 1 });
		expect(await count(db, "hevy_workouts WHERE id = 'w2026-06-04'")).toBe(0);
		expect(await count(db, "hevy_sets WHERE workout_id = 'w2026-06-04'")).toBe(0);
		expect(await snapshot(db, NOW)).toEqual(expected(fewer));
	});

	test("an account that returns no workouts writes nothing", async () => {
		const db = testDB();
		await collect(db, fakeHevy(history()).client(), NOW);
		const before = await count(db, "hevy_sets");
		await expect(collect(db, fakeHevy([], { count: 0 }).client(), NOW)).rejects.toThrow(/not writing/);
		expect(await count(db, "hevy_sets")).toBe(before);
	});

	test("a rate limit is waited out and retried; only GETs are made", async () => {
		const db = testDB();
		const hevy = fakeHevy(history(), { throttle: 2 });
		const r = await collect(db, hevy.client(), NOW);
		expect(r.requests).toBe(hevy.calls.length);
		expect(await count(db, "hevy_workouts")).toBe(history().length);
	});
});

// Friday 2026-12-04's session: 5 to 6 PM Pacific, bench and curls.
const FRIDAY: HevyWorkout = {
	id: "wfriday",
	title: "Friday",
	start_time: "2026-12-05T01:00:00+00:00",
	end_time: "2026-12-05T02:00:00+00:00",
	updated_at: "2026-12-05T02:00:00.000Z",
	exercises: [
		{ index: 0, title: "Bench Press", exercise_template_id: "BENCH", sets: [set(40, 10, "warmup"), set(70, 8), set(70, 8)] },
		{ index: 1, title: "Bicep Curl", exercise_template_id: "CURL", sets: [set(14, 10)] },
	],
};
const at = (iso: string) => Date.parse(iso) / 1000;

describe("the light job", () => {
	test("reads the newest page and writes only the new workout, with no template it holds", async () => {
		const db = testDB();
		await collect(db, fakeHevy(history()).client(), NOW);
		const hevy = fakeHevy([FRIDAY, ...history()]);
		const r = await collectRecent(db, () => hevy.client(), at("2026-12-05T01:30:00Z"));
		expect(r).toMatchObject({ skipped: false, workouts: 1, sets: 4, templates: 0, requests: 1 });
		expect(hevy.calls).toEqual(["/workouts"]);
		expect(await count(db, "hevy_workouts")).toBe(history().length + 1);
	});

	test("once today's workout is in, it stops without a request (or the key)", async () => {
		const db = testDB();
		await collect(db, fakeHevy([FRIDAY, ...history()]).client(), NOW);
		const r = await collectRecent(db, () => { throw new Error("no request expected"); }, at("2026-12-05T02:15:00Z"));
		expect(r).toMatchObject({ skipped: true, requests: 0 });
	});

	test("nothing new writes nothing; an empty DB takes the page and its templates", async () => {
		const db = testDB();
		await collect(db, fakeHevy(history()).client(), NOW);
		const before = await count(db, "hevy_sets");
		expect(await collectRecent(db, () => fakeHevy(history()).client(), at("2026-12-05T01:30:00Z"))).toMatchObject({ workouts: 0, requests: 1 });
		expect(await count(db, "hevy_sets")).toBe(before);
		const empty = testDB();
		const r = await collectRecent(empty, () => fakeHevy(history()).client(), at("2026-12-05T01:30:00Z"));
		expect(r.workouts).toBe(RECENT);
		expect(await count(empty, "hevy_templates")).toBeGreaterThan(0);
	});
});

describe("latest", () => {
	test("the session for the hour after it ends: how long ago, its sets by group", async () => {
		const db = testDB();
		await collect(db, fakeHevy([FRIDAY, ...history()]).client(), NOW);
		expect(await hevyLatest(db, { now: at("2026-12-05T02:20:00Z") })).toEqual({
			workout: {
				endedMinutesAgo: 20,
				minutes: 60,
				exercises: 2,
				workSets: 3,
				groups: [
					{ group: "chest", sets: 2 },
					{ group: "biceps", sets: 1 },
					{ group: "shoulders", sets: 1 },
					{ group: "triceps", sets: 1 },
				],
			},
		});
	});

	test("nothing after the hour, before it ends, or with no workouts", async () => {
		const db = testDB();
		await collect(db, fakeHevy([FRIDAY, ...history()]).client(), NOW);
		expect(await hevyLatest(db, { now: at("2026-12-05T03:01:00Z") })).toEqual({ workout: null });
		expect(await hevyLatest(db, { now: at("2026-12-05T01:59:00Z") })).toEqual({ workout: null });
		expect(await hevyLatest(testDB(), CTX)).toEqual({ workout: null });
	});

	test("says nothing but groups and counts: no times, titles, ids or weights", async () => {
		const db = testDB();
		await collect(db, fakeHevy([FRIDAY, ...history()]).client(), NOW);
		const json = JSON.stringify(await hevyLatest(db, { now: at("2026-12-05T02:20:00Z") }));
		expect(json).not.toMatch(/T\d\d:\d\d|Friday|Bench|Curl|wfriday|weight|reps|kg/);
	});
});

describe("privacy", () => {
	test("the snapshot publishes only aggregates: dates, effort, days kept, heat — no sets, weights, ids, titles or times", async () => {
		const db = testDB();
		await collect(db, fakeHevy(history()).client(), NOW);
		const out = (await snapshot(db, NOW)) as { weeks: object[]; days: object[] };
		expect(Object.keys(out)).toEqual(["username", "profileUrl", "weeks", "days"]);
		for (const w of out.weeks) expect(Object.keys(w)).toEqual(["from", "to", "elapsed", "effort", "before", "hit", "planned", "plan"]);
		for (const d of out.days) for (const v of Object.values(d)) expect(typeof v).toBe("number");
		const json = JSON.stringify(out);
		expect(json).not.toMatch(/T\d\d:\d\d/);
		expect(json).not.toContain("Workout");
		expect(json).not.toContain("Bench");
		expect(json).not.toContain("secret-user-id");
		expect(json).not.toMatch(/"w2026/);
		expect(json).not.toMatch(/weight|reps|sets|minutes|title|records|_time/);
	});

	test("the tools answer in aggregates, through yesterday", async () => {
		const db = testDB();
		await collect(db, fakeHevy(history()).client(), NOW);
		for (const out of [await hevyWeeks(db, {}, CTX), await hevyMuscles(db, {}, CTX), await hevyStatus(db)]) {
			const json = JSON.stringify(out);
			expect(json).not.toMatch(/T\d\d:\d\d/);
			expect(json).not.toMatch(/Workout|Bench|Curl|Plank|w2026|secret-user-id|weight|reps|kg/);
		}
	});
});

describe("tools", () => {
	test("weeks: Monday to Sunday, the newest ending yesterday", async () => {
		const db = testDB();
		await collect(db, fakeHevy(history()).client(), NOW);
		const out = await hevyWeeks(db, { weeks: "2" }, CTX);
		expect(out.through).toBe("2026-12-03");
		expect(out.weeks).toHaveLength(2);
		// Last week: Tue, Thu, Sat trained, five planned days, three hit.
		expect(out.weeks[0]).toMatchObject({ from: "2026-11-23", through: "2026-11-29", daysElapsed: 7, daysTrained: 3, workouts: 3, plannedDays: 5, plannedDaysHit: 3 });
		// This week: Monday to Thursday so far; Tuesday's and Thursday's workouts.
		expect(out.weeks[1]).toMatchObject({ from: "2026-11-30", daysElapsed: 4, daysTrained: 2, workouts: 2, plannedDays: 3, plannedDaysHit: 2 });
		// The card's effort for the same week.
		const card = (await snapshot(db, NOW)) as { weeks: { effort: number }[] };
		expect(out.weeks[1]!.effort).toBe(card.weeks.at(-1)!.effort);
	});

	test("muscles: work sets by group, primary in full and secondaries half", async () => {
		const db = testDB();
		await collect(db, fakeHevy(history()).client(), NOW);
		const out = await hevyMuscles(db, { days: "7" }, CTX);
		expect(out).toMatchObject({ from: "2026-11-27", through: "2026-12-03" });
		// Sat 28, Tue 1, Thu 3: two bench work sets each (chest 1, triceps and shoulders 0.5).
		expect(out.groups.find((g) => g.group === "chest")?.sets).toBe(6);
		expect(out.groups.find((g) => g.group === "triceps")?.sets).toBe(3);
		expect(out.groups.reduce((s, g) => s + g.percent, 0)).toBeGreaterThan(97);
	});

	test("status: workouts held and the last run", async () => {
		const db = testDB();
		await collect(db, fakeHevy(history()).client(), NOW);
		expect(await hevyStatus(db)).toMatchObject({ workouts: history().length, firstMonth: "2026-06", lastRun: null });
	});

	test("inputs are checked", async () => {
		const db = testDB();
		for (const weeks of ["0", "abc", "1.5"]) await expect(hevyWeeks(db, { weeks }, CTX)).rejects.toBeInstanceOf(BadInput);
		for (const days of ["6", "x"]) await expect(hevyMuscles(db, { days }, CTX)).rejects.toBeInstanceOf(BadInput);
		await collect(db, fakeHevy(history()).client(), NOW);
		expect((await hevyWeeks(db, { weeks: 26 }, CTX)).weeks).toHaveLength(26);
		// Too many is clamped, not refused; "" is the default.
		expect((await hevyWeeks(db, { weeks: "27" }, CTX)).weeks).toHaveLength(26);
		expect((await hevyWeeks(db, { weeks: "" }, CTX)).weeks).toHaveLength(8);
	});

	test("the clock is ctx.now, not the system's", async () => {
		const db = testDB();
		await collect(db, fakeHevy(history()).client(), NOW);
		setSystemTime(new Date("2030-01-01T00:00:00Z"));
		expect((await hevyWeeks(db, {}, CTX)).through).toBe("2026-12-03");
		expect(await hevyMuscles(db, { days: "7" }, CTX)).toMatchObject({ through: "2026-12-03" });
	});

	test("an empty DB answers with the same keys, through null", async () => {
		const db = testDB();
		await collect(db, fakeHevy(history()).client(), NOW);
		const empty = testDB();
		const keys = (o: object) => Object.keys(o).sort();
		expect(keys(await hevyMuscles(empty, {}, CTX))).toEqual(keys(await hevyMuscles(db, {}, CTX)));
		expect(await hevyMuscles(empty, {}, CTX)).toEqual({ from: null, through: null, groups: [] });
		expect(keys(await hevyWeeks(empty, {}, CTX))).toEqual(keys(await hevyWeeks(db, {}, CTX)));
		expect(await hevyWeeks(empty, { weeks: 2 }, CTX)).toEqual({ through: null, plan: "Tuesday to Saturday", weeks: [] });
		expect(await hevyStatus(empty)).toEqual({ workouts: 0, firstMonth: null, lastRun: null });
	});
});

describe("the Worker", () => {
	test("the tools are reachable by name over GET and RPC", async () => {
		const db = testDB();
		await collect(db, fakeHevy(history()).client(), NOW);
		setSystemTime(new Date(NOW * 1000));
		const worker = new Data({} as never, { DB: db } as Env);
		expect(await (await worker.fetch(new Request("https://d/v1/hevy/weeks?weeks=2"))).json()).toEqual(await hevyWeeks(db, { weeks: 2 }, CTX));
		expect(await worker.call("hevy", "muscles", { days: 7 })).toEqual(await hevyMuscles(db, { days: 7 }, CTX));
		expect(await worker.call("hevy", "status")).toMatchObject({ workouts: history().length });
		expect((await worker.fetch(new Request("https://d/v1/hevy/weeks?weeks=nope"))).status).toBe(400);
	});
});

describe("contract", () => {
	test("weeks parses with the schema /ask reads it with (@whois/domain/hevy), empty and full", async () => {
		const db = testDB();
		expect(HevyWeeks.parse(await hevyWeeks(db, {}, CTX))).toEqual(await hevyWeeks(db, {}, CTX));
		await collect(db, fakeHevy(history()).client(), NOW);
		const full = await hevyWeeks(db, { weeks: 26 }, CTX);
		expect(full.weeks.some((w) => w.workouts > 0)).toBe(true);
		expect(HevyWeeks.parse(full)).toEqual(full);
	});

	test("latest parses with @whois/domain/hevy's schema, empty and live", async () => {
		const db = testDB();
		expect(HevyLatest.parse(await hevyLatest(db, CTX))).toEqual({ workout: null });
		await collect(db, fakeHevy([FRIDAY, ...history()]).client(), NOW);
		const live = await hevyLatest(db, { now: at("2026-12-05T02:20:00Z") });
		expect(HevyLatest.parse(live)).toEqual(live);
	});
});
