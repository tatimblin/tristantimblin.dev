import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { amcFiles, checkAmc, checkAmcFilms, checkBike, checkGithub, checkJson, checkVolo, hevyText, lastVoloRun, MAX_AGE_MS, pageviewsText, pretty, PULLS, staleness } from "./lib.ts";

const committed = readFileSync(new URL("../../src/data/bike-stats.csv", import.meta.url), "utf8");
const voloText = readFileSync(new URL("../../src/2026/data/volo.json", import.meta.url), "utf8");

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

const file = (path) => readFileSync(new URL(`../../src/${path}`, import.meta.url), "utf8");

describe("the JSON files round-trip through their formatters", () => {
	test("hevy keeps its one-line rows; github, pageviews and volo are tab-indented", () => {
		expect(hevyText(JSON.parse(file("2026/data/hevy.json")))).toBe(file("2026/data/hevy.json"));
		expect(pretty(JSON.parse(file("2026/data/github.json")))).toBe(file("2026/data/github.json"));
		expect(pretty(JSON.parse(file("data/pageviews.json")))).toBe(file("data/pageviews.json"));
		expect(pretty(JSON.parse(file("2026/data/volo.json")))).toBe(file("2026/data/volo.json"));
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
		// A committed file with a fixture still to play (the real one may have
		// none left once a season ends).
		const pending = volo();
		const games = pending.seasons.at(-1).games;
		games.push({ ...games.at(-1), result: null, for: null, against: null, forfeit: false });
		const pendingText = text(pending);
		const scored = JSON.parse(pendingText);
		const open = scored.seasons.at(-1).games.find((g) => !g.result);
		Object.assign(open, { result: "W", for: 10, against: 2 });
		expect(checkVolo(text(scored), pendingText)).toBeNull();
		const cancelled = JSON.parse(pendingText);
		cancelled.seasons.at(-1).games = cancelled.seasons.at(-1).games.filter((g) => g.result);
		expect(checkVolo(text(cancelled), pendingText)).toBeNull();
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

	test("the last due run is the latest Wednesday or Thursday 05:40 Pacific", () => {
		const last = (now: string) => new Date(lastVoloRun(at(now))).toISOString();
		// Winter (PST, UTC-8): 13:40 UTC. 2026-12-16 is a Wednesday.
		expect(last("2026-12-16T14:00:00Z")).toBe("2026-12-16T13:40:00.000Z");
		expect(last("2026-12-16T13:39:00Z")).toBe("2026-12-10T13:40:00.000Z");
		expect(last("2026-12-17T14:00:00Z")).toBe("2026-12-17T13:40:00.000Z");
		expect(last("2026-12-22T14:00:00Z")).toBe("2026-12-17T13:40:00.000Z");
		// Summer (PDT, UTC-7): 12:40 UTC. 2026-07-15 is a Wednesday.
		expect(last("2026-07-15T12:40:00Z")).toBe("2026-07-15T12:40:00.000Z");
		expect(last("2026-07-15T12:39:00Z")).toBe("2026-07-09T12:40:00.000Z");
		expect(last("2026-07-20T14:00:00Z")).toBe("2026-07-16T12:40:00.000Z");
		// Just after Pacific midnight, the Pacific date (Thursday) decides, not UTC's (Friday).
		expect(last("2026-07-17T06:59:00Z")).toBe("2026-07-16T12:40:00.000Z");
	});

	test("Friday to Tuesday, last Thursday's snapshot is fine; a missed run is not", () => {
		const thursday = "2026-12-17T13:40:05Z";
		for (const now of ["2026-12-18T14:00:00Z", "2026-12-20T14:00:00Z", "2026-12-22T14:00:00Z", "2026-12-23T13:00:00Z"]) expect(stale(thursday, now)).toBeNull();
		// Wednesday's run is due by the nightly's 14:00: Thursday's is a failed run.
		expect(stale(thursday, "2026-12-23T14:00:00Z")).toMatch(/built 144h ago/);
		expect(stale("2026-12-23T13:40:05Z", "2026-12-23T14:00:00Z")).toBeNull();
		// Bike keeps its 26h.
		expect(PULLS.bike.maxAgeMs).toBeUndefined();
		expect(staleness(thursday, at("2026-12-18T16:00:00Z"))).toMatch(/built 26h ago/);
	});
});

describe("amc", () => {
	const amcText = readFileSync(new URL("../../src/2026/data/amc.json", import.meta.url), "utf8");
	const filmsText = readFileSync(new URL("../../src/2026/data/amc-films.json", import.meta.url), "utf8");
	const amc = () => JSON.parse(amcText);
	const films = () => JSON.parse(filmsText);

	test("one snapshot, two files, as the data Worker's snapshot writes them", () => {
		expect(amcFiles({ amc: amc(), films: films() })).toEqual([amcText, filmsText]);
		expect(PULLS.amc.files.map((f) => f.file)).toEqual(["src/2026/data/amc.json", "src/2026/data/amc-films.json"]);
		expect(PULLS.amc.maxAgeMs).toBeUndefined();
	});

	test("checkAmc: the committed file, a new showing, a new stamp or a cancelled booking pass", () => {
		expect(checkAmc(amcText, amcText)).toBeNull();
		expect(checkAmc(amcText, null)).toBeNull();
		const booked = amc();
		booked.updated = "2026-12-13T13:47:00.000Z";
		booked.movies.push({ ...booked.movies.at(-1), name: "Booked", iso: "2027-01-01", upcoming: true });
		expect(checkAmc(pretty(booked), amcText)).toBeNull();
		expect(checkAmc(amcText, pretty(booked))).toBeNull();
	});

	test("checkAmc refuses junk, another shape, a malformed movie and a lost showing", () => {
		expect(checkAmc("<html>", amcText)).toBe("not JSON");
		expect(checkAmc(JSON.stringify({ movies: [] }), amcText)).toMatch(/shape/);
		expect(checkAmc(JSON.stringify({ updated: null, movies: [] }), amcText)).toBe("no movies");
		const bad = amc();
		bad.movies[0].iso = "Dec 25";
		expect(checkAmc(pretty(bad), amcText)).toBe("a malformed movie");
		// A seen showing lost, on a fixture: the committed counts grow nightly.
		const movie = (name, upcoming) => ({ name, iso: "2026-12-01", date: "Dec 1", day: "Mon", ...(upcoming && { upcoming }) });
		const was = pretty({ updated: "a", movies: [movie("A"), movie("B"), movie("C", true)] });
		expect(checkAmc(pretty({ updated: "b", movies: [movie("A"), movie("C", true)] }), was)).toBe("fewer seen movies than committed (1 < 2)");
	});

	test("checkAmcFilms: films are only ever added to", () => {
		expect(checkAmcFilms(filmsText, filmsText)).toBeNull();
		const added = films();
		added["brand-new"] = { title: "Brand New", imdb_id: null, primary_genre: "Other" };
		expect(checkAmcFilms(pretty(added), filmsText)).toBeNull();
		const lost = films();
		delete lost.air;
		expect(checkAmcFilms(pretty(lost), filmsText)).toBe("1 committed film(s) missing (air)");
		expect(checkAmcFilms("[]", filmsText)).toBe("not an object");
		expect(checkAmcFilms(JSON.stringify({ "Bad Key": {} }), filmsText)).toBe("a malformed film");
	});
});

describe("checkGithub", () => {
	const github = () => ({
		updated: "2026-12-13",
		username: "Me",
		stars: 3,
		days: [
			["2026-12-12", 0, null],
			["2026-12-13", 2, 0],
		],
		repos: [{ name: "me/site", url: "https://github.com/me/site", lang: "TypeScript" }],
		dayLanguages: { "2026-12-13": { TypeScript: 2 } },
		languageColors: { TypeScript: "#3178c6" },
		upstream: [{ date: "2026-12-01", repo: "them/lib", number: 7, url: "https://github.com/them/lib/pull/7" }],
	});
	const check = (edit) => {
		const g = github();
		edit(g);
		return checkGithub(pretty(g), pretty(github()));
	};

	test("passes the fixture, and the committed file against itself", () => {
		expect(check(() => {})).toBeNull();
		expect(checkGithub(file("2026/data/github.json"), file("2026/data/github.json"))).toBeNull();
		expect(PULLS.github.files[0].check).toBe(checkGithub);
	});

	test("keeps checkJson's rules", () => {
		expect(checkGithub("<!DOCTYPE html>", null)).toBe("not JSON");
		expect(check((g) => g.days.shift())).toMatch(/days shrank/);
	});

	test("refuses each privacy leak", () => {
		expect(check((g) => (g.stars = { "me/secret": 3 }))).toMatch(/stars/);
		expect(check((g) => (g.upstream[0].private = false))).toMatch(/upstream PR with other fields/);
		expect(check((g) => Object.assign(g.upstream[0], { repo: "me/secret", url: "https://github.com/me/secret/pull/7" }))).toMatch(/viewer's own/);
		expect(check((g) => (g.upstream[0].url = "https://github.com/me/secret/pull/7"))).toMatch(/upstream URL/);
		expect(check((g) => (g.repos[0].private = true))).toMatch(/project with other fields/);
		expect(check((g) => (g.repos[0].url = "https://github.com/me/secret"))).toMatch(/project URL/);
		expect(check((g) => (g.days[1][2] = 1))).toMatch(/index out of range/);
		expect(check((g) => (g.dayLanguages["me/secret"] = {}))).toMatch(/not a date/);
		expect(check((g) => (g.dayLanguages["2026-12-13"].Secret = 1))).toMatch(/without a colour/);
		expect(check((g) => (g.updated = "me/secret"))).toMatch(/repository outside/);
		expect(check((g) => (g.languageColors.TypeScript = "https://github.com/me/secret"))).toMatch(/repository outside/);
	});
});

describe("PULLS", () => {
	const entries = Object.entries(PULLS);
	test("every file of every entry has a check, and a transform is a function or absent", () => {
		for (const [, e] of entries) {
			for (const f of e.files) expect([f.file, typeof f.check]).toEqual([expect.stringMatching(/^src\/(2026\/)?data\//), "function"]);
			expect(["undefined", "function"]).toContain(typeof e.transform);
		}
	});

	test("the transforms write each file's format", async () => {
		expect(await PULLS.github.transform('{"a":[1]}')).toBe('{\n\t"a": [\n\t\t1\n\t]\n}\n');
		const hevy = { username: "u", profileUrl: "p", weeks: [{ from: "w" }], days: [{ chest: 1 }, {}] };
		expect(await PULLS.hevy.transform(JSON.stringify(hevy))).toBe(
			'{\n\t"username": "u",\n\t"profileUrl": "p",\n\t"weeks": [\n\t\t{"from":"w"}\n\t],\n\t"days": [\n\t\t{"chest":1},\n\t\t{}\n\t]\n}\n',
		);
		expect(await PULLS.amc.transform('{"amc":{"x":1},"films":{"y":2}}')).toEqual(['{\n\t"x": 1\n}\n', '{\n\t"y": 2\n}\n']);
		expect(PULLS.bike.transform).toBeUndefined();
		expect(await PULLS.volo.transform('{"a":[1]}')).toBe('{\n\t"a": [\n\t\t1\n\t]\n}\n');
	});

	test("pageviews keeps only post and demo pages", async () => {
		const day = "2026-12-11";
		const snap = {
			updated: "2026-12-12",
			source: "goatcounter",
			code: "x",
			metric: "visitors",
			days: [{ date: day, visitors: 6 }],
			pathDays: [
				{ date: day, path: "/txt/a/", visitors: 3 },
				{ date: day, path: "/elsewhere/", visitors: 2 },
				{ date: day, path: "/demo/d/", visitors: 1 },
			],
		};
		const out = JSON.parse(await pageviewsText(JSON.stringify(snap), { posts: ["a"], demos: ["d"] }));
		expect(out.pathDays.map((r) => r.path)).toEqual(["/demo/d/", "/txt/a/"]);
		expect(out.paths).toEqual({ "/demo/d/": { reads: 1, recent: 1 }, "/txt/a/": { reads: 3, recent: 3 } });
	});

	test("hevy refuses lost weeks, but not the days that drop each Monday", () => {
		const f = (weeks, days) => JSON.stringify({ username: "u", profileUrl: "p", weeks: Array(weeks).fill({}), days: Array(days).fill({}) });
		const check = PULLS.hevy.files[0].check;
		expect(check(f(8, 50), f(8, 56))).toBeNull();
		expect(check(f(7, 56), f(8, 56))).toMatch(/weeks shrank/);
	});
});
