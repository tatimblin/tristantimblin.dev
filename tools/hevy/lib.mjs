/**
 * Pure helpers for tools/hevy/fetch.mjs — everything that turns Hevy API
 * responses into src/data/hevy.json, kept free of network calls so it can be
 * unit tested (lib.test.mjs).
 */

// Days are bucketed in the owner's time zone: a 9 PM Pacific workout is
// tomorrow in UTC, and the week row would put it on the wrong day.
export const TIME_ZONE = "America/Los_Angeles";

// How far back the muscle-group totals reach.
export const MUSCLE_WINDOW_DAYS = 30;

export const RECENT_LIMIT = 5;

/** "2026-12-02" for an instant, in TIME_ZONE. */
export function localDate(iso, timeZone = TIME_ZONE) {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(new Date(iso));
}

/** The calendar date `days` before a "YYYY-MM-DD" date. */
export function addDays(date, days) {
	const d = new Date(`${date}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/** The seven dates ending on `today`, oldest first. */
export function lastSevenDays(today) {
	return Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
}

/** Warm-up sets are not work, so they count toward neither sets nor volume. */
const isWorkSet = (set) => set.type !== "warmup";

function workoutStats(workout) {
	let sets = 0;
	let volumeKg = 0;
	for (const exercise of workout.exercises ?? []) {
		for (const set of exercise.sets ?? []) {
			if (!isWorkSet(set)) continue;
			sets += 1;
			if (set.weight_kg && set.reps) volumeKg += set.weight_kg * set.reps;
		}
	}
	return { sets, volumeKg: Math.round(volumeKg) };
}

/**
 * The public summary. DATES ONLY, NO TIMES OF DAY: this file ships to every
 * visitor, and a history of start times is a schedule of when its owner is
 * at the gym. Duration is kept; it says nothing about when. Notes,
 * descriptions and media are dropped too.
 *
 * @param {object} input
 * @param {number} input.count            total workouts, from /v1/workouts/count
 * @param {object[]} input.workouts       newest first, covering MUSCLE_WINDOW_DAYS
 * @param {Map<string, object>} input.templates  exercise_template_id → template
 * @param {string} input.today            "YYYY-MM-DD" in TIME_ZONE
 * @param {object} input.user             /v1/user/info `data`
 */
export function summarise({ count, workouts, templates, today, user }) {
	const trainedDates = new Set(workouts.map((w) => localDate(w.start_time)));

	const week = lastSevenDays(today).map((date) => ({
		date,
		trained: trainedDates.has(date),
	}));

	// Primary muscle gets a full set, each secondary half — the usual way to
	// credit a compound lift without double counting it.
	const since = addDays(today, -(MUSCLE_WINDOW_DAYS - 1));
	const muscles = {};
	for (const workout of workouts) {
		if (localDate(workout.start_time) < since) continue;
		for (const exercise of workout.exercises ?? []) {
			const template = templates.get(exercise.exercise_template_id);
			if (!template) continue;
			const sets = (exercise.sets ?? []).filter(isWorkSet).length;
			const credit = (group, share) => {
				if (!group || group === "other") return;
				muscles[group] = (muscles[group] ?? 0) + sets * share;
			};
			credit(template.primary_muscle_group, 1);
			for (const group of template.secondary_muscle_groups ?? []) credit(group, 0.5);
		}
	}

	const recent = workouts.slice(0, RECENT_LIMIT).map((workout) => {
		const primary = new Set();
		for (const exercise of workout.exercises ?? []) {
			const group = templates.get(exercise.exercise_template_id)?.primary_muscle_group;
			if (group && group !== "other") primary.add(group);
		}
		return {
			id: workout.id,
			title: workout.title,
			date: localDate(workout.start_time),
			minutes: Math.round(
				(Date.parse(workout.end_time) - Date.parse(workout.start_time)) / 60_000,
			),
			exercises: workout.exercises?.length ?? 0,
			...workoutStats(workout),
			muscles: [...primary],
		};
	});

	return {
		username: user.username,
		profileUrl: user.url,
		weightUnit: user.weight_unit,
		count,
		week,
		weekCount: week.filter((d) => d.trained).length,
		muscleWindowDays: MUSCLE_WINDOW_DAYS,
		muscles: Object.fromEntries(
			Object.entries(muscles).sort(([, a], [, b]) => b - a),
		),
		recent,
	};
}
