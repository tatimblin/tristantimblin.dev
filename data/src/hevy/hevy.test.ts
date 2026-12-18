import { afterEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import { HevyLatest, HevyMuscles, HevyProgress, HevyLately, HevySession, HevyWeeks } from "@whois/domain/hevy";
import { addDays } from "@whois/domain/time";
import { type AnySet, localDate, summarise, windowStart } from "./rules";
import { testDB } from "../db.test-helper";
import { BadInput, type Env } from "../source";
import { client, type HevyTemplate, type HevyWorkout } from "./api";
import { collectOne } from "./collect";
import { snapshot } from "./read";
import { hevyLatest, hevyLately, hevyMuscles, hevyProgress, hevySession, hevyStatus, hevyWeeks, LATELY_WEEKS } from "./tools";
import { heatLevel, layerOpacity } from "@whois/domain/hevy-figure";

// The Worker entry imports cloudflare:workers, which bun doesn't have.
mock.module("cloudflare:workers", () => ({
	WorkerEntrypoint: class {
		ctx: unknown;
		env: unknown;
		constructor(ctx: unknown, env: unknown) {
			this.ctx = ctx;
			this.env = env;
		}
	},
}));
const { default: Data } = await import("../index");
const { hevy: source } = await import("./index");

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
	{ id: "SQUAT", title: "Squat (Barbell)", type: "weight_reps", primary_muscle_group: "quadriceps", secondary_muscle_groups: ["glutes", "hamstrings"] },
];
/** Hevy's whole library, as the bulk list pages it: his templates first, then
 *  enough others for a second page. */
const LIBRARY: HevyTemplate[] = [
	...TEMPLATES,
	...Array.from({ length: 120 }, (_, i) => ({ id: `LIB${i}`, title: `Library ${i}`, type: "weight_reps", primary_muscle_group: "other", secondary_muscle_groups: [] })),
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
 *  6 PM Pacific, getting stronger; squats on Saturdays (a set of 15 that
 *  `progress` skips); a deleted custom exercise ("GONE") now and then.
 *  Newest first, as Hevy pages them. */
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
				...(new Date(`${d}T12:00:00Z`).getUTCDay() === 6
					? [{ index: 5, title: "Squat (Barbell)", exercise_template_id: "SQUAT", sets: [set(80 + i, 5), set(140, 15)] }]
					: []),
			],
		});
	}
	return out.reverse();
}

/** A Hevy that holds `workouts`, behind a fetch that only answers GETs. */
function fakeHevy(workouts: HevyWorkout[], opts: { throttle?: number } = {}) {
	const h = { workouts, calls: [] as string[], throttle: opts.throttle ?? 0 };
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
		if (path === "/user/info") return json({ data: USER });
		if (path === "/exercise_templates") {
			const page = Number(url.searchParams.get("page"));
			const size = Number(url.searchParams.get("pageSize"));
			const all = LIBRARY.map((t) => ({ ...t, equipment: "barbell", is_custom: false }));
			return json({ page, page_count: Math.ceil(all.length / size), exercise_templates: all.slice((page - 1) * size, page * size) });
		}
		const one = path.match(/^\/workouts\/([^/]+)$/);
		if (one) {
			const w = h.workouts.find((x) => x.id === one[1]);
			return w ? json(w) : json({ error: "not found" }, 404);
		}
		return json({ error: "not found" }, 404);
	}) as typeof fetch;
	return Object.assign(h, { fetch: f, client: () => client("key", f, async () => {}) });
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

/** D1 as the webhook leaves it once every workout has been delivered (the
 *  backfill), oldest first, through one Hevy client. */
async function seed(db: ReturnType<typeof testDB>, workouts: HevyWorkout[], hevy = fakeHevy(workouts)) {
	const c = hevy.client();
	for (const w of [...workouts].reverse()) await collectOne(db, c, w.id, NOW);
	return hevy;
}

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

describe("collectOne", () => {
	test("stores the workout as Hevy answered it, and its sets", async () => {
		const db = testDB();
		const hevy = fakeHevy([FRIDAY]);
		const r = await collectOne(db, hevy.client(), FRIDAY.id, NOW);
		expect(r).toMatchObject({ workouts: 1, sets: 4 });
		const row = await db.prepare("SELECT title, start_time, json FROM hevy_workouts WHERE id = ?1").bind(FRIDAY.id).first<{ title: string; start_time: string; json: string }>();
		expect(JSON.parse(row!.json)).toEqual(FRIDAY);
		expect([row!.title, row!.start_time]).toEqual([FRIDAY.title, FRIDAY.start_time]);
		const sets = await db.prepare("SELECT exercise_index, set_index, exercise_template_id, set_type, weight_kg, reps FROM hevy_sets ORDER BY exercise_index, set_index").all();
		expect(sets.results).toEqual([
			{ exercise_index: 0, set_index: 0, exercise_template_id: "BENCH", set_type: "warmup", weight_kg: 40, reps: 10 },
			{ exercise_index: 0, set_index: 1, exercise_template_id: "BENCH", set_type: "normal", weight_kg: 70, reps: 8 },
			{ exercise_index: 0, set_index: 2, exercise_template_id: "BENCH", set_type: "normal", weight_kg: 70, reps: 8 },
			{ exercise_index: 1, set_index: 0, exercise_template_id: "CURL", set_type: "normal", weight_kg: 14, reps: 10 },
		]);
	});

	test("templates it lacks come from one bulk page, which is kept whole; then none are read", async () => {
		const db = testDB();
		const hevy = fakeHevy([FRIDAY, ...history()]);
		const c = hevy.client();
		const r = await collectOne(db, c, FRIDAY.id, NOW);
		// Bench and curl, unknown, both on page 1: one call, and all 100 on it kept.
		expect(hevy.calls.filter((p) => p === "/exercise_templates")).toHaveLength(1);
		expect(r.templates).toBe(100);
		expect(await count(db, "hevy_templates")).toBe(100);
		expect(await db.prepare("SELECT primary_muscle_group AS p, secondary_muscle_groups AS s FROM hevy_templates WHERE id = 'BENCH'").first()).toEqual({ p: "chest", s: '["triceps","shoulders"]' });
		hevy.calls.length = 0;
		await collectOne(db, c, "w2026-12-01", NOW);
		expect(hevy.calls).toEqual(["/workouts/w2026-12-01"]);
	});

	test("one Hevy no longer lists (a deleted custom exercise) is looked for to the last page, and stays unknown", async () => {
		const db = testDB();
		const old = history().find((w) => w.exercises!.some((e) => e.exercise_template_id === "GONE"))!;
		const hevy = fakeHevy([old]);
		await collectOne(db, hevy.client(), old.id, NOW);
		expect(hevy.calls.filter((p) => p === "/exercise_templates")).toHaveLength(2);
		expect(await count(db, "hevy_templates")).toBe(LIBRARY.length);
		expect(await count(db, "hevy_templates WHERE id = 'GONE'")).toBe(0);
	});

	test("the username and profile URL are read once, when hevy_state lacks them", async () => {
		const db = testDB();
		const hevy = fakeHevy([FRIDAY, ...history()]);
		const c = hevy.client();
		await collectOne(db, c, FRIDAY.id, NOW);
		await collectOne(db, c, "w2026-12-01", NOW);
		expect(hevy.calls.filter((p) => p === "/user/info")).toHaveLength(1);
		const state = await db.prepare("SELECT key, value FROM hevy_state WHERE key IN ('username', 'profile_url') ORDER BY key").all();
		expect(state.results).toEqual([
			{ key: "profile_url", value: USER.url },
			{ key: "username", value: USER.username },
		]);
	});

	test("a repeat, or an edit, replaces the workout whole", async () => {
		const db = testDB();
		const hevy = await seed(db, [FRIDAY, ...history()]);
		const before = [await count(db, "hevy_workouts"), await count(db, "hevy_sets")];
		await collectOne(db, hevy.client(), FRIDAY.id, NOW);
		expect([await count(db, "hevy_workouts"), await count(db, "hevy_sets")]).toEqual(before);
		const edited = { ...FRIDAY, title: "Edited", exercises: [{ index: 0, exercise_template_id: "BENCH", sets: [set(100, 3)] }] };
		await collectOne(db, fakeHevy([edited]).client(), FRIDAY.id, NOW);
		expect((await db.prepare("SELECT weight_kg, reps FROM hevy_sets WHERE workout_id = ?1").bind(FRIDAY.id).all()).results).toEqual([{ weight_kg: 100, reps: 3 }]);
		expect(JSON.parse((await db.prepare("SELECT json FROM hevy_workouts WHERE id = ?1").bind(FRIDAY.id).first<{ json: string }>())!.json).title).toBe("Edited");
	});

	test("the snapshot built from webhook-stored workouts is what summarise() makes of them", async () => {
		const db = testDB();
		const all = history();
		await seed(db, all);
		expect(await count(db, "hevy_workouts")).toBe(all.length);
		expect(await count(db, "hevy_sets")).toBe(all.flatMap((w) => w.exercises!.flatMap((e) => e.sets!)).length);
		expect(await snapshot(db, NOW)).toEqual(expected(all));
	});

	test("a rate limit is waited out and retried; only GETs are made", async () => {
		const db = testDB();
		const hevy = fakeHevy([FRIDAY], { throttle: 2 });
		const r = await collectOne(db, hevy.client(), FRIDAY.id, NOW);
		expect(r.requests).toBe(hevy.calls.length);
		expect(await count(db, "hevy_workouts")).toBe(1);
	});
});

describe("the morning run", () => {
	test("makes no Hevy request; it only rebuilds the snapshot", async () => {
		const db = testDB();
		await seed(db, history());
		const real = globalThis.fetch;
		globalThis.fetch = (() => {
			throw new Error("no request expected");
		}) as unknown as typeof fetch;
		try {
			expect(await source.collect({ DB: db } as Env, NOW)).toEqual({ rows: 0, note: "snapshot only" });
		} finally {
			globalThis.fetch = real;
		}
		expect(source.runs).toEqual([{ at: "05:45" }]);
		expect(await source.snapshot!(db, NOW)).toEqual(expected(history()));
	});
});

describe("latest", () => {
	test("the session for the hour after it ends: how long ago, its sets by group", async () => {
		const db = testDB();
		await seed(db, [FRIDAY, ...history()]);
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
		await seed(db, [FRIDAY, ...history()]);
		expect(await hevyLatest(db, { now: at("2026-12-05T03:01:00Z") })).toEqual({ workout: null });
		expect(await hevyLatest(db, { now: at("2026-12-05T01:59:00Z") })).toEqual({ workout: null });
		expect(await hevyLatest(testDB(), CTX)).toEqual({ workout: null });
	});

	test("says nothing but groups and counts: no times, titles, ids or weights", async () => {
		const db = testDB();
		await seed(db, [FRIDAY, ...history()]);
		const json = JSON.stringify(await hevyLatest(db, { now: at("2026-12-05T02:20:00Z") }));
		expect(json).not.toMatch(/T\d\d:\d\d|Friday|Bench|Curl|wfriday|weight|reps|kg/);
	});
});

describe("session", () => {
	const LIVE = at("2026-12-05T02:20:00Z");

	test("the newest, live: its groups with their role, and its lifts in order", async () => {
		const db = testDB();
		await seed(db, [FRIDAY, ...history()]);
		expect(await hevySession(db, {}, { now: LIVE })).toEqual({
			session: {
				day: "2026-12-04",
				endedMinutesAgo: 20,
				minutes: 60,
				exercises: 2,
				workSets: 3,
				// 70 × 8 twice and 14 × 10 = 1,260 kg; the warmup adds nothing.
				volume: 2778,
				groups: [
					{ group: "chest", sets: 2, role: "primary" },
					{ group: "biceps", sets: 1, role: "primary" },
					{ group: "shoulders", sets: 1, role: "secondary" },
					{ group: "triceps", sets: 1, role: "secondary" },
				],
				lifts: [
					{ name: "Bench Press", sets: 2 },
					{ name: "Bicep Curl", sets: 1 },
				],
			},
		});
	});

	test("`ago` steps back; past the hour it isn't live; one not yet ended isn't there", async () => {
		const db = testDB();
		await seed(db, [FRIDAY, ...history()]);
		const thursday = await hevySession(db, { ago: "1" }, { now: LIVE });
		expect(thursday.session).toMatchObject({ day: "2026-12-03", endedMinutesAgo: null, exercises: 3, workSets: 5 });
		// Misc counts as a lift though its group ("other") gets nothing.
		expect(thursday.session!.lifts.map((l) => l.name)).toEqual(["Bench Press", "Bicep Curl", "Misc"]);
		expect((await hevySession(db, {}, { now: at("2026-12-05T03:01:00Z") })).session).toMatchObject({ day: "2026-12-04", endedMinutesAgo: null });
		expect(await hevySession(db, {}, CTX)).toEqual(thursday);
		expect(await hevySession(db, { ago: 0 }, { now: at("2026-06-01T00:00:00Z") })).toEqual({ session: null });
		expect(await hevySession(testDB(), {}, CTX)).toEqual({ session: null });
		for (const ago of ["-1", "x"]) await expect(hevySession(db, { ago }, CTX)).rejects.toBeInstanceOf(BadInput);
	});

	test("volume: a session with no weighted work sets lifted 0 lb", async () => {
		const db = testDB();
		const plank: HevyWorkout = {
			...FRIDAY,
			id: "wplank",
			exercises: [{ index: 0, title: "Plank", exercise_template_id: "PLANK", sets: [set(null, null, "normal", 60), set(20, 10, "warmup")] }],
		};
		await seed(db, [plank, ...history()]);
		expect((await hevySession(db, {}, { now: LIVE })).session).toMatchObject({ day: "2026-12-04", workSets: 1, volume: 0 });
	});
});

describe("lately", () => {
	test("four calendar weeks through this Sunday, planned and trained; planned days hit through yesterday; the homepage's figure", async () => {
		const db = testDB();
		await seed(db, [FRIDAY, ...history()]);
		// Friday noon: today's session hasn't happened.
		const out = await hevyLately(db, {}, CTX);
		expect(out.through).toBe("2026-12-04");
		expect(out.weeks).toBe(LATELY_WEEKS);
		expect(out.days).toHaveLength(28);
		expect(out.days[0]).toEqual({ day: "2026-11-09", planned: false, trained: false });
		expect(out.days.at(-1)).toEqual({ day: "2026-12-06", planned: false, trained: false });
		// Tuesday, Thursday and Saturday trained; Friday (today) and Saturday ahead not yet.
		expect(out.days.slice(21).map((d) => `${d.planned ? "p" : "-"}${d.trained ? "x" : "."}`)).toEqual(["-.", "px", "p.", "px", "p.", "p.", "-."]);
		// Three whole weeks of 5 planned days, 3 hit each; this week Tue–Thu, 2 hit.
		expect(out).toMatchObject({ plannedDays: 18, plannedDaysHit: 11, weeksOnPlan: 0 });
		// The groups in the widget's steps, hottest first, figure groups only.
		expect(out.groups[0]!.group).toBe("chest");
		for (const g of out.groups) expect([1, 0.55, 0.25]).toContain(g.level);
		expect(out.groups.some((g) => g.group === "other")).toBe(false);
		// That evening: today trained, so it counts.
		const evening = await hevyLately(db, { weeks: "2" }, { now: at("2026-12-05T02:20:00Z") });
		expect(evening.days).toHaveLength(14);
		expect(evening.days.find((d) => d.day === "2026-12-04")).toEqual({ day: "2026-12-04", planned: true, trained: true });
		expect(evening).toMatchObject({ plannedDays: 9, plannedDaysHit: 6 });
	});

	test("weeks on plan: whole weeks back from last week with every planned day hit", async () => {
		const db = testDB();
		// Tuesday to Saturday, every week from Nov 2 on.
		const all: HevyWorkout[] = [];
		for (let d = "2026-11-03"; d < "2026-12-04"; d = addDays(d, 1)) {
			if (![2, 3, 4, 5, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) continue;
			all.push({ ...FRIDAY, id: `w${d}`, start_time: `${addDays(d, 1)}T01:00:00+00:00`, end_time: `${addDays(d, 1)}T02:00:00+00:00`, updated_at: `${addDays(d, 1)}T02:00:00.000Z` });
		}
		await seed(db, all.reverse());
		const out = await hevyLately(db, {}, CTX);
		expect(out).toMatchObject({ weeksOnPlan: 4, plannedDays: 18, plannedDaysHit: 18 });
	});

	test("record: the newest new best estimated max of the last 14 days, over every earlier set, in lb", async () => {
		const db = testDB();
		await seed(db, [FRIDAY, ...history()]);
		// Squats go up 1 kg a session (Saturdays); the set of 15 doesn't count.
		const squat = (day: string) => history().find((w) => w.id === `w${day}`)!.exercises!.find((e) => e.exercise_template_id === "SQUAT")!.sets![0]!.weight_kg!;
		const lb = (kg: number) => Math.round(kg * (1 + 5 / 30) * 2.20462);
		expect((await hevyLately(db, {}, CTX)).record).toEqual({ name: "Squat (Barbell)", max: lb(squat("2026-11-28")), previous: lb(squat("2026-11-21")), day: "2026-11-28" });
	});

	test("record: none when nothing beat what came before; none on an empty DB", async () => {
		const db = testDB();
		// The same Friday session, every Friday since October: never a new best.
		const same: HevyWorkout[] = [];
		for (let d = "2026-10-02"; d <= "2026-12-04"; d = addDays(d, 7))
			same.push({ ...FRIDAY, id: `w${d}`, start_time: `${addDays(d, 1)}T01:00:00+00:00`, end_time: `${addDays(d, 1)}T02:00:00+00:00`, updated_at: `${addDays(d, 1)}T02:00:00.000Z` });
		await seed(db, same.reverse());
		expect((await hevyLately(db, {}, { now: at("2026-12-05T02:20:00Z") })).record).toBeNull();
		expect((await hevyLately(testDB(), {}, CTX)).record).toBeNull();
	});

	test("the level is the homepage widget's: heatLevel, then layerOpacity's three steps", () => {
		expect([20, 9, 4, 1.5, 1].map((h) => layerOpacity(heatLevel(h)))).toEqual([1, 1, 0.55, 0.25, 0]);
	});

	test("inputs are checked; an empty DB answers the same keys", async () => {
		const db = testDB();
		for (const weeks of ["1", "x"]) await expect(hevyLately(db, { weeks }, CTX)).rejects.toBeInstanceOf(BadInput);
		// Too many is clamped, as `weeks`.
		expect((await hevyLately(db, { weeks: 9 }, CTX)).weeks).toBe(8);
		expect(await hevyLately(testDB(), {}, CTX)).toEqual({ through: null, weeks: 4, groups: [], days: [], plannedDays: 0, plannedDaysHit: 0, weeksOnPlan: 0, record: null });
	});
});

describe("progress", () => {
	const lb = (kg: number) => Math.round(kg * 2.20462);

	test("without an exercise: the most-trained weighted lifts, each week's estimated max in lb", async () => {
		const db = testDB();
		await seed(db, history());
		const out = await hevyProgress(db, { weeks: "4" }, CTX);
		expect(out).toMatchObject({ from: "2026-11-09", through: "2026-12-03" });
		// Squats only on Saturdays: three weeks to the others' four; no plank (a hold).
		expect(out.exercises.map((e) => [e.name, e.weeks.length])).toEqual([
			["Bench Press", 4],
			["Bicep Curl", 4],
			["Misc", 4],
			["Squat (Barbell)", 3],
		]);
		expect((await hevyProgress(db, { limit: 2 }, CTX)).exercises).toHaveLength(2);
	});

	test("an exercise by alias: its muscles, weekly max, best set and gain; sets over 12 reps skipped", async () => {
		const db = testDB();
		await seed(db, history());
		const out = await hevyProgress(db, { exercise: "SQUAT", weeks: 4 }, CTX);
		const kg = (id: string) => history().find((w) => w.id === id)!.exercises!.find((e) => e.exercise_template_id === "SQUAT")!.sets![0]!.weight_kg!;
		const max = (id: string) => lb(kg(id) * (1 + 5 / 30));
		expect(out.exercises).toEqual([
			{
				name: "Squat (Barbell)",
				primary: "quadriceps",
				secondary: ["glutes", "hamstrings"],
				unit: "lb",
				weeks: [
					{ from: "2026-11-09", max: max("w2026-11-14") },
					{ from: "2026-11-16", max: max("w2026-11-21") },
					{ from: "2026-11-23", max: max("w2026-11-28") },
				],
				best: { weight: lb(kg("w2026-11-28")), reps: 5, day: "2026-11-28" },
				gain: max("w2026-11-28") - max("w2026-11-14"),
			},
		]);
		// By title, any case, with or without its equipment.
		for (const exercise of ["squat (barbell)", "Squat"]) expect(await hevyProgress(db, { exercise, weeks: 4 }, CTX)).toEqual(out);
		expect((await hevyProgress(db, { exercise: "bench press" }, CTX)).exercises.map((e) => e.name)).toEqual(["Bench Press"]);
	});

	test("a lift with no sets in the window falls back to its most trained variant, then the most recent", async () => {
		const db = testDB();
		await seed(db, history());
		// No barbell squats lately; Landmine Squat on two days, Front Squat on one, later.
		await db.prepare("DELETE FROM hevy_sets WHERE exercise_template_id = 'SQUAT'").run();
		await db
			.prepare("INSERT INTO hevy_templates (id, title, type, primary_muscle_group, secondary_muscle_groups) VALUES ('LANDMINE', 'Landmine Squat', 'weight_reps', 'quadriceps', '[\"glutes\"]'), ('FRONT', 'Front Squat', 'weight_reps', 'quadriceps', '[]')")
			.run();
		const add = (workout: string, id: string, kg: number) =>
			db.prepare("INSERT INTO hevy_sets (workout_id, exercise_index, set_index, exercise_template_id, set_type, weight_kg, reps) VALUES (?1, 9, 0, ?2, 'normal', ?3, 8)").bind(workout, id, kg).run();
		await add("w2026-11-26", "LANDMINE", 60);
		await add("w2026-12-01", "LANDMINE", 65);
		await add("w2026-12-03", "FRONT", 70);
		const out = await hevyProgress(db, { exercise: "squat", weeks: 4 }, CTX);
		expect(out.exercises.map((e) => [e.name, e.weeks.length])).toEqual([["Landmine Squat", 2]]);
		expect(out.unknown).toBeUndefined();
		// A tie on weeks goes to the most recent: one more Front Squat week.
		await add("w2026-11-19", "FRONT", 70);
		expect((await hevyProgress(db, { exercise: "squat", weeks: 4 }, CTX)).exercises[0]!.name).toBe("Front Squat");
		// An exact lift with sets still wins over its variants.
		expect((await hevyProgress(db, { exercise: "landmine squat", weeks: 4 }, CTX)).exercises[0]!.name).toBe("Landmine Squat");
	});

	test("an unknown exercise is said back; today counts once he's trained", async () => {
		const db = testDB();
		await seed(db, [FRIDAY, ...history()]);
		expect(await hevyProgress(db, { exercise: "zercher squat" }, CTX)).toEqual({ from: "2026-06-08", through: "2026-12-03", exercises: [], unknown: "zercher squat" });
		const live = await hevyProgress(db, { exercise: "Bench Press", weeks: 4 }, { now: at("2026-12-05T02:20:00Z") });
		expect(live.through).toBe("2026-12-04");
		expect(live.exercises[0]!.weeks.at(-1)).toEqual({ from: "2026-11-30", max: lb(70 * (1 + 8 / 30)) });
	});

	test("inputs are checked; an empty DB answers the same keys", async () => {
		const db = testDB();
		for (const weeks of ["3", "x"]) await expect(hevyProgress(db, { weeks }, CTX)).rejects.toBeInstanceOf(BadInput);
		for (const limit of ["0", "1.5"]) await expect(hevyProgress(db, { limit }, CTX)).rejects.toBeInstanceOf(BadInput);
		await expect(hevyProgress(db, { exercise: 7 }, CTX)).rejects.toBeInstanceOf(BadInput);
		expect(await hevyProgress(db, { exercise: "bench" }, CTX)).toEqual({ from: null, through: null, exercises: [] });
		await seed(db, history());
		expect((await hevyProgress(db, { weeks: 99 }, CTX)).from).toBe("2025-12-08");
	});
});

describe("privacy", () => {
	test("the snapshot publishes only aggregates: dates, effort, days kept, heat — no sets, weights, ids, titles or times", async () => {
		const db = testDB();
		await seed(db, history());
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
		await seed(db, history());
		// status's webhookAt is the last delivery's time, by design.
		const status = { ...(await hevyStatus(db)), webhookAt: null };
		for (const out of [await hevyWeeks(db, {}, CTX), await hevyMuscles(db, {}, CTX), status, await hevyLately(db, {}, CTX)]) {
			const json = JSON.stringify(out);
			expect(json).not.toMatch(/T\d\d:\d\d/);
			expect(json).not.toMatch(/Workout|Bench|Curl|Plank|w2026|secret-user-id|weight|reps|kg/);
		}
	});

	test("progress and session name exercises and give lb, but no times, workout titles or ids", async () => {
		const db = testDB();
		await seed(db, [FRIDAY, ...history()]);
		const live = { now: at("2026-12-05T02:20:00Z") };
		for (const out of [await hevyProgress(db, { weeks: 52, limit: 6 }, live), await hevySession(db, {}, live), await hevySession(db, { ago: 1 }, live)]) {
			const json = JSON.stringify(out);
			expect(json).toContain("Bench Press");
			expect(json).not.toMatch(/T\d\d:\d\d/);
			expect(json).not.toMatch(/Workout|Friday|wfriday|w2026|secret-user-id|kg|Old Thing|GONE/);
		}
	});
});

describe("tools", () => {
	test("weeks: Monday to Sunday, the newest ending yesterday", async () => {
		const db = testDB();
		await seed(db, history());
		const out = await hevyWeeks(db, { weeks: "2" }, CTX);
		expect(out.through).toBe("2026-12-03");
		expect(out.weeks).toHaveLength(2);
		// Last week: Tue, Thu, Sat trained, five planned days, three hit.
		expect(out.weeks[0]).toMatchObject({ from: "2026-11-23", through: "2026-11-29", daysElapsed: 7, daysTrained: 3, workouts: 3, plannedDays: 5, plannedDaysHit: 3 });
		// This week: Monday to Thursday so far; Tuesday's and Thursday's workouts.
		expect(out.weeks[1]).toMatchObject({ from: "2026-11-30", daysElapsed: 4, daysTrained: 2, workouts: 2, plannedDays: 3, plannedDaysHit: 2 });
		// Each day trained, for counting a calendar month: Tuesday's and Thursday's.
		expect(out.weeks[1]!.days!.map((d) => [d.day, d.workouts])).toEqual([
			["2026-12-01", 1],
			["2026-12-03", 1],
		]);
		expect(out.weeks[0]!.days!.map((d) => d.day)).toEqual(["2026-11-24", "2026-11-26", "2026-11-28"]);
		expect(out.weeks[1]!.days!.reduce((s, d) => s + d.workSets, 0)).toBe(out.weeks[1]!.workSets);
		// The card's effort for the same week.
		const card = (await snapshot(db, NOW)) as { weeks: { effort: number }[] };
		expect(out.weeks[1]!.effort).toBe(card.weeks.at(-1)!.effort);
	});

	test("muscles: work sets by group, primary in full and secondaries half", async () => {
		const db = testDB();
		await seed(db, history());
		const out = await hevyMuscles(db, { days: "7" }, CTX);
		expect(out).toMatchObject({ from: "2026-11-27", through: "2026-12-03" });
		// Sat 28, Tue 1, Thu 3: two bench work sets each (chest 1, triceps and shoulders 0.5).
		expect(out.groups.find((g) => g.group === "chest")?.sets).toBe(6);
		expect(out.groups.find((g) => g.group === "triceps")?.sets).toBe(3);
		expect(out.groups.reduce((s, g) => s + g.percent, 0)).toBeGreaterThan(97);
		// The contract's shape (/chat's lifting reads it), and on an empty DB.
		expect(HevyMuscles.parse(out)).toEqual(out);
		expect(HevyMuscles.parse(await hevyMuscles(testDB(), {}, CTX))).toEqual({ from: null, through: null, groups: [] });
	});

	test("status: workouts held and the last run", async () => {
		const db = testDB();
		await seed(db, history());
		expect(await hevyStatus(db)).toMatchObject({ workouts: history().length, firstMonth: "2026-06", lastRun: null });
	});

	test("inputs are checked", async () => {
		const db = testDB();
		for (const weeks of ["0", "abc", "1.5"]) await expect(hevyWeeks(db, { weeks }, CTX)).rejects.toBeInstanceOf(BadInput);
		for (const days of ["6", "x"]) await expect(hevyMuscles(db, { days }, CTX)).rejects.toBeInstanceOf(BadInput);
		await seed(db, history());
		expect((await hevyWeeks(db, { weeks: 26 }, CTX)).weeks).toHaveLength(26);
		// Too many is clamped, not refused; "" is the default.
		expect((await hevyWeeks(db, { weeks: "27" }, CTX)).weeks).toHaveLength(26);
		expect((await hevyWeeks(db, { weeks: "" }, CTX)).weeks).toHaveLength(8);
	});

	test("the clock is ctx.now, not the system's", async () => {
		const db = testDB();
		await seed(db, history());
		setSystemTime(new Date("2030-01-01T00:00:00Z"));
		expect((await hevyWeeks(db, {}, CTX)).through).toBe("2026-12-03");
		expect(await hevyMuscles(db, { days: "7" }, CTX)).toMatchObject({ through: "2026-12-03" });
	});

	test("an empty DB answers with the same keys, through null", async () => {
		const db = testDB();
		await seed(db, history());
		const empty = testDB();
		const keys = (o: object) => Object.keys(o).sort();
		expect(keys(await hevyMuscles(empty, {}, CTX))).toEqual(keys(await hevyMuscles(db, {}, CTX)));
		expect(await hevyMuscles(empty, {}, CTX)).toEqual({ from: null, through: null, groups: [] });
		expect(keys(await hevyWeeks(empty, {}, CTX))).toEqual(keys(await hevyWeeks(db, {}, CTX)));
		expect(await hevyWeeks(empty, { weeks: 2 }, CTX)).toEqual({ through: null, plan: "Tuesday to Saturday", weeks: [] });
		expect(await hevyStatus(empty)).toEqual({ workouts: 0, firstMonth: null, lastRun: null, webhookAt: null });
	});
});

describe("the webhook", () => {
	const TOKEN = "s3cret-token";
	/** POSTs a delivery to the Worker; returns its response and the work it handed to waitUntil. */
	async function deliver(db: ReturnType<typeof testDB>, hevy: ReturnType<typeof fakeHevy>, body: string, auth = TOKEN) {
		const work: Promise<unknown>[] = [];
		const worker = new Data({ waitUntil: (p: Promise<unknown>) => work.push(p) } as never, { DB: db, HEVY_API_KEY: "key", HEVY_WEBHOOK_TOKEN: TOKEN } as unknown as Env);
		const real = globalThis.fetch;
		globalThis.fetch = hevy.fetch;
		try {
			const res = await worker.fetch(new Request("https://d/v1/hevy/webhook", { method: "POST", headers: { authorization: auth, "content-type": "application/json" }, body }));
			await Promise.all(work);
			return res;
		} finally {
			globalThis.fetch = real;
		}
	}

	test("a delivery with the token: 200 at once, then that workout in D1 and the delivery kept", async () => {
		const db = testDB();
		await seed(db, history());
		const hevy = fakeHevy([FRIDAY, ...history()]);
		const res = await deliver(db, hevy, JSON.stringify({ workoutId: FRIDAY.id }));
		expect([res.status, await res.text()]).toEqual([200, "OK"]);
		expect(hevy.calls).toEqual([`/workouts/${FRIDAY.id}`]);
		expect(await count(db, "hevy_workouts")).toBe(history().length + 1);
		const last = await db.prepare("SELECT value FROM hevy_state WHERE key = 'webhook_last'").first<{ value: string }>();
		expect(JSON.parse(last!.value).body).toBe(JSON.stringify({ workoutId: FRIDAY.id }));
		expect((await hevyStatus(db)).webhookAt).not.toBeNull();
		// Hevy may send an id twice: the same rows, not more.
		const sets = await count(db, "hevy_sets");
		await deliver(db, hevy, JSON.stringify({ workoutId: FRIDAY.id }));
		expect(await count(db, "hevy_sets")).toBe(sets);
	});

	test("a wrong or missing token is 401 and does nothing", async () => {
		const db = testDB();
		const hevy = fakeHevy([FRIDAY]);
		for (const auth of ["", "nope"]) expect((await deliver(db, hevy, JSON.stringify({ workoutId: FRIDAY.id }), auth)).status).toBe(401);
		expect(hevy.calls).toEqual([]);
		expect(await count(db, "hevy_workouts")).toBe(0);
	});

	test("still 200 when the body has no id or Hevy can't find the workout (a non-200 would get the hook dropped)", async () => {
		const db = testDB();
		const hevy = fakeHevy([]);
		expect((await deliver(db, hevy, "not json")).status).toBe(200);
		expect((await deliver(db, hevy, JSON.stringify({ workoutId: "missing" }))).status).toBe(200);
		expect(await count(db, "hevy_workouts")).toBe(0);
	});
});

describe("the Worker", () => {
	test("the tools are reachable by name over GET and RPC", async () => {
		const db = testDB();
		await seed(db, history());
		setSystemTime(new Date(NOW * 1000));
		const worker = new Data({} as never, { DB: db } as Env);
		expect(await (await worker.fetch(new Request("https://d/v1/hevy/weeks?weeks=2"))).json()).toEqual(await hevyWeeks(db, { weeks: 2 }, CTX));
		expect(await worker.call("hevy", "muscles", { days: 7 })).toEqual(await hevyMuscles(db, { days: 7 }, CTX));
		expect(await worker.call("hevy", "status")).toMatchObject({ workouts: history().length });
		expect((await worker.fetch(new Request("https://d/v1/hevy/weeks?weeks=nope"))).status).toBe(400);
		expect(await (await worker.fetch(new Request("https://d/v1/hevy/progress?exercise=squat&weeks=8&limit=1"))).json()).toEqual(
			await hevyProgress(db, { exercise: "squat", weeks: 8 }, CTX),
		);
		expect(await (await worker.fetch(new Request("https://d/v1/hevy/session?ago=2"))).json()).toEqual(await hevySession(db, { ago: 2 }, CTX));
		expect(await worker.call("hevy", "session", { ago: 1 })).toEqual(await hevySession(db, { ago: 1 }, CTX));
		expect(await worker.call("hevy", "lately", { weeks: 5 })).toEqual(await hevyLately(db, { weeks: 5 }, CTX));
		expect(await worker.call("hevy", "progress", { limit: 2 })).toEqual(await hevyProgress(db, { limit: 2 }, CTX));
		expect((await worker.fetch(new Request("https://d/v1/hevy/progress?weeks=2"))).status).toBe(400);
	});
});

describe("contract", () => {
	test("weeks parses with the schema /ask reads it with (@whois/domain/hevy), empty and full", async () => {
		const db = testDB();
		expect(HevyWeeks.parse(await hevyWeeks(db, {}, CTX))).toEqual(await hevyWeeks(db, {}, CTX));
		await seed(db, history());
		const full = await hevyWeeks(db, { weeks: 26 }, CTX);
		expect(full.weeks.some((w) => w.workouts > 0)).toBe(true);
		expect(HevyWeeks.parse(full)).toEqual(full);
	});

	test("latest parses with @whois/domain/hevy's schema, empty and live", async () => {
		const db = testDB();
		expect(HevyLatest.parse(await hevyLatest(db, CTX))).toEqual({ workout: null });
		await seed(db, [FRIDAY, ...history()]);
		const live = await hevyLatest(db, { now: at("2026-12-05T02:20:00Z") });
		expect(HevyLatest.parse(live)).toEqual(live);
	});

	test("session, lately and progress parse with @whois/domain/hevy's schemas, empty and full", async () => {
		const db = testDB();
		const all = async (ctx: typeof CTX) => [
			[HevySession, await hevySession(db, {}, ctx)],
			[HevyLately, await hevyLately(db, {}, ctx)],
			[HevyProgress, await hevyProgress(db, {}, ctx)],
			[HevyProgress, await hevyProgress(db, { exercise: "nope" }, ctx)],
		] as const;
		for (const [schema, out] of await all(CTX)) expect(schema.parse(out)).toEqual(out);
		await seed(db, [FRIDAY, ...history()]);
		for (const [schema, out] of await all({ now: at("2026-12-05T02:20:00Z") })) expect(schema.parse(out)).toEqual(out);
	});
});
