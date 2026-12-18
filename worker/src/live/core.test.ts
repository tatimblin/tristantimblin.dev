import { describe, expect, test } from "bun:test";
import type { Widget } from "@whois/chat-protocol/cards";
import { alive, workoutMoment, type StoredMoment } from "./core";

const W: Widget = { kind: "body", v: 1, data: {}, text: "" };
const LEGS = { day: "2026-12-18", title: "Leg day at the Y", endedMinutesAgo: 5, minutes: 41, exercises: 1, workSets: 4, volume: 9000, groups: [{ group: "quadriceps", sets: 4, role: "primary" as const }], lifts: [{ name: "Squat (Barbell)", sets: 4 }], best: null };

describe("alive", () => {
	test("a point in time: alive for its hold after it, with the time left", () => {
		const m: StoredMoment = { kind: "workout", key: "workout:a", at: 1_000, widget: W };
		expect(alive([m], 1_000 + 10 * 60_000)).toEqual([{ ...m, leftMs: 20 * 60_000 }]);
		expect(alive([m], 1_000 + 30 * 60_000)).toEqual([]);
	});
	test("no hold (music, alive only while its source says so): never kept here", () => {
		expect(alive([{ kind: "track", key: "track", at: 0, widget: W }], 0)).toEqual([]);
	});
});

describe("workoutMoment", () => {
	test("fresh: the session card, live, without his title, dated to when it ended", () => {
		const m = workoutMoment("a", LEGS, "2026-12-18", 10 * 60_000)!;
		expect(m).toMatchObject({ kind: "workout", key: "workout:a", at: 5 * 60_000, widget: { kind: "body", data: { title: "gym · today", live: { endedMinutesAgo: 5 } } } });
		expect(JSON.stringify(m)).not.toContain("Leg day");
	});
	test("past its hold, not live, or not there: none", () => {
		expect(workoutMoment("a", { ...LEGS, endedMinutesAgo: 30 }, "2026-12-18", 0)).toBeNull();
		expect(workoutMoment("a", { ...LEGS, endedMinutesAgo: null }, "2026-12-18", 0)).toBeNull();
		expect(workoutMoment("a", null, "2026-12-18", 0)).toBeNull();
	});
});
