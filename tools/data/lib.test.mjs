import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { checkBike, checkJson, checkVolo, hevyText, lastVoloRun, MAX_AGE_MS, pretty, PULLS, staleness } from "./lib.mjs";

const committed = readFileSync(new URL("../../src/data/bike-stats.csv", import.meta.url), "utf8");
const voloText = readFileSync(new URL("../../src/data/volo.json", import.meta.url), "utf8");

describe("checkBike", () => {
	test("the committed file passes against itself, and a new day passes", () => {
		expect(checkBike(committed, committed)).toBeNull();
		expect(checkBike(`${committed.trimEnd()}\n2099-01-01,9999,9999.5,999999\n`, committed)).toBeNull();
	});
	test("refuses a lost history, a bad header and junk rows", () => {
		const head = committed.split("\n").slice(0, 3).join("\n");
		expect(checkBike(head, committed)).toMatch(/fewer rows/);
		expect(checkBike(committed.replace("date,rides", "day,rides"), committed)).toMatch(/bad header/);
		expect(checkBike(`${committed.trimEnd()}\n<!DOCTYPE html>\n`, committed)).toMatch(/malformed/);
	});
});

describe("staleness", () => {
	const now = Date.parse("2026-12-13T14:00:00Z");
	test("today's run is fresh; a missed day or no header is not", () => {
		expect(staleness("2026-12-13T13:47:30Z", now)).toBeNull();
		expect(staleness(new Date(now - MAX_AGE_MS - 1).toISOString(), now)).toMatch(/built 26h ago/);
		expect(staleness(null, now)).toMatch(/no x-built-at/);
	});
});

const file = (name) => readFileSync(new URL(`../../src/data/${name}`, import.meta.url), "utf8");

describe("the JSON files round-trip through their formatters", () => {
	test("hevy keeps its one-line rows; github and pageviews are tab-indented", () => {
		expect(hevyText(JSON.parse(file("hevy.json")))).toBe(file("hevy.json"));
		expect(pretty(JSON.parse(file("github.json")))).toBe(file("github.json"));
		expect(pretty(JSON.parse(file("pageviews.json")))).toBe(file("pageviews.json"));
	});
});

describe("checkJson", () => {
	const prev = JSON.stringify({ updated: "a", days: [1, 2, 3] });
	const check = checkJson(["days"]);
	test("passes a same-shaped snapshot with more history", () => {
		expect(check(JSON.stringify({ updated: "b", days: [1, 2, 3, 4] }), prev)).toBeNull();
	});
	test("refuses junk, a changed shape and lost history", () => {
		expect(check("<!DOCTYPE html>", prev)).toBe("not JSON");
		expect(check(JSON.stringify({ updated: "b" }), prev)).toMatch(/keys changed/);
		expect(check(JSON.stringify({ updated: "b", days: [1] }), prev)).toMatch(/days shrank/);
	});
});

describe("checkVolo", () => {
	const volo = () => JSON.parse(voloText);
	const text = (v) => `${JSON.stringify(v, null, "\t")}\n`;

	test("the committed file passes against itself, and a new result or a cancelled fixture passes", () => {
		expect(checkVolo(voloText, voloText)).toBeNull();
		expect(checkVolo(voloText, null)).toBeNull();
		const scored = volo();
		const last = scored.seasons.at(-1);
		const open = last.games.find((g) => !g.result);
		Object.assign(open, { result: "W", for: 10, against: 2 });
		expect(checkVolo(text(scored), voloText)).toBeNull();
		const cancelled = volo();
		cancelled.seasons.at(-1).games = cancelled.seasons.at(-1).games.filter((g) => g.result);
		expect(checkVolo(text(cancelled), voloText)).toBeNull();
	});

	test("refuses junk, another shape, a lost season and lost results", () => {
		expect(checkVolo("<!DOCTYPE html>", voloText)).toBe("not JSON");
		expect(checkVolo("null", voloText)).toMatch(/shape/);
		expect(checkVolo(JSON.stringify({ updated: "x", seasons: [] }), voloText)).toMatch(/shape/);
		expect(checkVolo(JSON.stringify({ updated: "x", username: "u", seasons: [{ id: "a" }] }), voloText)).toMatch(/malformed/);
		const lost = volo();
		lost.seasons.shift();
		expect(checkVolo(text(lost), voloText)).toMatch(/1 committed season\(s\) missing/);
		const unscored = volo();
		const game = unscored.seasons[0].games[0];
		Object.assign(game, { result: null, for: null, against: null });
		expect(checkVolo(text(unscored), voloText)).toMatch(/fewer recorded results/);
		const blank = volo();
		for (const s of blank.seasons) for (const g of s.games) g.result = null;
		expect(checkVolo(text(blank), null)).toBe("not one recorded result");
	});
});

describe("volo staleness", () => {
	const at = (iso) => Date.parse(iso);
	const stale = (built, now) => staleness(built, at(now), PULLS.volo.maxAgeMs(at(now)));

	test("the last due run is the latest Wednesday or Thursday 13:47 UTC", () => {
		// 2026-12-16 is a Wednesday.
		expect(new Date(lastVoloRun(at("2026-12-16T14:00:00Z"))).toISOString()).toBe("2026-12-16T13:47:00.000Z");
		expect(new Date(lastVoloRun(at("2026-12-16T13:00:00Z"))).toISOString()).toBe("2026-12-10T13:47:00.000Z");
		expect(new Date(lastVoloRun(at("2026-12-17T14:00:00Z"))).toISOString()).toBe("2026-12-17T13:47:00.000Z");
		expect(new Date(lastVoloRun(at("2026-12-22T14:00:00Z"))).toISOString()).toBe("2026-12-17T13:47:00.000Z");
	});

	test("Friday to Tuesday, last Thursday's snapshot is fine; a missed run is not", () => {
		const thursday = "2026-12-17T13:47:05Z";
		for (const now of ["2026-12-18T14:00:00Z", "2026-12-20T14:00:00Z", "2026-12-22T14:00:00Z", "2026-12-23T13:00:00Z"]) expect(stale(thursday, now)).toBeNull();
		// Wednesday's run is due by the nightly's 14:00: Thursday's is a failed run.
		expect(stale(thursday, "2026-12-23T14:00:00Z")).toMatch(/built 144h ago/);
		expect(stale("2026-12-23T13:47:05Z", "2026-12-23T14:00:00Z")).toBeNull();
		// Bike keeps its 26h.
		expect(PULLS.bike.maxAgeMs).toBeUndefined();
		expect(staleness(thursday, at("2026-12-18T16:00:00Z"))).toMatch(/built 26h ago/);
	});
});
