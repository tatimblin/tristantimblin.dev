import { describe, expect, test } from "bun:test";
import { addDays, lastSevenDays, localDate, summarise } from "./lib.mjs";

/* Fixtures in the shapes of Hevy's GET /v1/workouts and /v1/exercise_templates/{id}. */
const set = (weight_kg, reps, type = "normal") => ({ type, weight_kg, reps });
const workout = (id, start_time, minutes, exercises) => ({
	id,
	title: `Workout ${id}`,
	description: "private note",
	start_time,
	end_time: new Date(Date.parse(start_time) + minutes * 60_000).toISOString(),
	exercises,
});

const templates = new Map([
	["BENCH", { primary_muscle_group: "chest", secondary_muscle_groups: ["triceps", "shoulders"] }],
	["CURL", { primary_muscle_group: "biceps", secondary_muscle_groups: [] }],
	["MISC", { primary_muscle_group: "other", secondary_muscle_groups: [] }],
]);

const user = { username: "me", url: "https://hevy.com/user/me", weight_unit: "lbs" };

describe("dates", () => {
	test("buckets by Pacific day, not UTC", () => {
		// 03:00 UTC Dec 2 is 7 PM Dec 1 in San Francisco.
		expect(localDate("2026-12-02T03:00:00Z")).toBe("2026-12-01");
	});

	test("addDays crosses months", () => {
		expect(addDays("2026-12-01", -1)).toBe("2026-11-30");
	});

	test("lastSevenDays ends today, oldest first", () => {
		expect(lastSevenDays("2026-12-02")).toEqual([
			"2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29",
			"2026-11-30", "2026-12-01", "2026-12-02",
		]);
	});
});

describe("summarise", () => {
	const workouts = [
		workout("b", "2026-12-02T21:00:00Z", 60, [
			{ exercise_template_id: "BENCH", sets: [set(20, 10, "warmup"), set(60, 10), set(60, 8)] },
			{ exercise_template_id: "MISC", sets: [set(null, null)] },
		]),
		workout("a", "2026-12-02T02:00:00Z", 45, [
			{ exercise_template_id: "CURL", sets: [set(10, 12)] },
		]),
		workout("old", "2026-10-01T18:00:00Z", 30, [
			{ exercise_template_id: "CURL", sets: [set(10, 12)] },
		]),
	];
	const out = summarise({ count: 61, workouts, templates, today: "2026-12-02", user });

	test("marks the days trained in the last week", () => {
		expect(out.week.filter((d) => d.trained).map((d) => d.date)).toEqual([
			"2026-12-01",
			"2026-12-02",
		]);
		expect(out.weekCount).toBe(2);
	});

	test("credits primary sets fully and secondary by half, inside the window only", () => {
		expect(out.muscles).toEqual({ chest: 2, triceps: 1, shoulders: 1, biceps: 1 });
	});

	test("skips warm-ups in sets and volume", () => {
		expect(out.recent[0]).toMatchObject({ sets: 3, volumeKg: 1080, minutes: 60, muscles: ["chest"] });
	});

	test("publishes dates, never times of day or notes", () => {
		const json = JSON.stringify(out);
		expect(json).not.toContain("T21:00");
		expect(json).not.toContain("private note");
		expect(out.recent[0].date).toBe("2026-12-02");
	});
});
