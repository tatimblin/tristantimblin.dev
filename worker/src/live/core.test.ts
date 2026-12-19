import { describe, expect, test } from "bun:test";
import type { Widget } from "@whois/chat-protocol/cards";
import { MOMENTS, rankOf } from "@whois/chat-protocol/moments";
import { CARDS } from "@whois/chat-protocol/cards";
import { alive, releaseMoment, withMoment, workoutMoment, type StoredMoment } from "./core";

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

describe("the ranks", () => {
	test("a workout over a release over music", () => {
		expect(["track", "release", "workout"].map(rankOf)).toEqual([1, 2, 3]);
		expect(MOMENTS.release.holdMs).toBe(12 * 60 * 60_000);
	});
});

const H = 60 * 60_000;
const DOTGRID = { date: "2026-12-15", repo: "tatimblin/dotgrid", name: "dotgrid", tag: "v0.1.6", version: "v0.1.6", title: "v0.1.6", url: "https://github.com/tatimblin/dotgrid/releases/tag/v0.1.6", language: "JavaScript", publishedAt: "2026-12-16T03:00:00.000Z" };
const PUBLISHED = Date.parse(DOTGRID.publishedAt);

describe("releaseMoment", () => {
	test("fresh: the tag the headline, the repository its unit, its language, when, linked to the release", () => {
		const m = releaseMoment(DOTGRID, PUBLISHED + 2 * H + 5 * 60_000)!;
		expect(m).toMatchObject({ kind: "release", key: "release:tatimblin/dotgrid@v0.1.6", at: PUBLISHED });
		expect(m.widget).toMatchObject({
			kind: "stat",
			v: 1,
			data: { name: "github", title: "GitHub · new release", display: "v0.1.6", unit: "dotgrid", items: [{ label: "language", value: "JavaScript" }], caption: "released 2 hours ago", href: DOTGRID.url },
		});
		expect(CARDS.get("stat@1")!.schema.safeParse(m.widget.data).success).toBe(true);
		expect(m.widget.text).toBe("GitHub · new release: v0.1.6 dotgrid (released 2 hours ago). language: JavaScript");
		expect(releaseMoment({ ...DOTGRID, language: null }, PUBLISHED)!.widget.data).not.toHaveProperty("items");
		expect((releaseMoment(DOTGRID, PUBLISHED + 30_000)!.widget.data as { caption: string }).caption).toBe("released just now");
	});
	test("12 hours after it, or none: no moment", () => {
		expect(releaseMoment(DOTGRID, PUBLISHED + 12 * H)).toBeNull();
		expect(releaseMoment(DOTGRID, PUBLISHED + 11 * H)).not.toBeNull();
		expect(releaseMoment(undefined, PUBLISHED)).toBeNull();
	});
	test("alive for 12 hours after it, its caption counted from when it was published", () => {
		const m = releaseMoment(DOTGRID, PUBLISHED + 60_000)!;
		const [later] = alive([m], PUBLISHED + 5 * H);
		expect(later).toMatchObject({ leftMs: 7 * H, widget: { data: { caption: "released 5 hours ago" } } });
		expect(later!.widget.text).toContain("released 5 hours ago");
		expect(alive([m], PUBLISHED + 12 * H)).toEqual([]);
	});
	test("a newer release replaces the one showing, and its 12 hours start again; a workout stays", () => {
		const old = releaseMoment(DOTGRID, PUBLISHED)!;
		const lift: StoredMoment = { kind: "workout", key: "workout:a", at: PUBLISHED, widget: W };
		const newer = releaseMoment({ ...DOTGRID, repo: "tatimblin/sonos-sdk", name: "sonos-sdk", tag: "sonos-sdk-v0.15.2", version: "v0.15.2", publishedAt: new Date(PUBLISHED + 10 * H).toISOString() }, PUBLISHED + 10 * H)!;
		const kept = withMoment([old, lift], newer);
		expect(kept.map((m) => m.key)).toEqual(["workout:a", "release:tatimblin/sonos-sdk@sonos-sdk-v0.15.2"]);
		// 13 hours after the first: only the newer, 9 hours left.
		expect(alive(kept, PUBLISHED + 13 * H).map((m) => [m.key, m.leftMs])).toEqual([["release:tatimblin/sonos-sdk@sonos-sdk-v0.15.2", 9 * H]]);
		// The same release again: one, not two.
		expect(withMoment([old], old)).toEqual([old]);
	});
});
