import { readFileSync } from "node:fs";
import { describe, expect, mock, test } from "bun:test";
import { PULLS } from "../../tools/data/lib.ts";
import { testDB } from "./db.test-helper";
import { BadInput, enumOf, type Env, wholeNumber } from "./source";
import { SOURCES } from "./sources";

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
const { default: Data } = await import("./index");
const { due, slots, TICK } = await import("./schedule");
const worker = () => new Data({} as never, { DB: testDB() } as unknown as Env);

// Names every plain object inherits: they must be refused like any unknown tool.
const PROTOTYPE = ["constructor", "toString", "__proto__"];

describe("tool lookup", () => {
	test("RPC refuses prototype names as unknown tools", () => {
		for (const name of PROTOTYPE) {
			expect(() => worker().call("hevy", name)).toThrow(BadInput);
			expect(() => worker().call("hevy", name)).toThrow(`no tool hevy.${name}`);
		}
	});

	test("GET refuses prototype names with the unknown tool's 404", async () => {
		const get = (path: string) => worker().fetch(new Request(`https://data.test${path}`));
		const unknown = await (await get("/v1/hevy/nope")).json();
		// All three, though "toString" already misses the route's [a-z_-] pattern.
		for (const name of PROTOTYPE) {
			const r = await get(`/v1/hevy/${name}`);
			expect(r.status).toBe(404);
			expect(await r.json()).toEqual(unknown);
		}
	});

	test("real tools still resolve on both paths", async () => {
		expect(await worker().call("hevy", "status")).toBeDefined();
		expect((await worker().fetch(new Request("https://data.test/v1/hevy/status"))).status).toBe(200);
	});
});

describe("registration", () => {
	test("wrangler.jsonc has the one cron, every TICK minutes", () => {
		const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
		expect(JSON.parse(wrangler.match(/"crons":\s*(\[[^\]]*\])/)![1]!)).toEqual([`*/${TICK} * * * *`]);
	});

	test("every source with a snapshot is pulled by the nightly", () => {
		for (const s of SOURCES.filter((s) => s.snapshot)) expect(Object.keys(PULLS)).toContain(s.name);
	});
});

describe("the schedule", () => {
	// A week of ticks from Sunday 2027-01-03 00:00 Pacific (PST), and one from
	// Sunday 2027-07-04 (PDT).
	const week = (start: string) => Array.from({ length: (7 * 1440) / TICK }, (_, i) => Date.parse(start) + i * TICK * 60_000);
	const WINTER = week("2027-01-03T08:00:00Z");
	const SUMMER = week("2027-07-04T07:00:00Z");

	test("every run sits on the tick grid", () => {
		for (const s of SOURCES) for (const r of s.runs) for (const m of slots(r)) expect([s.name, m % TICK]).toEqual([s.name, 0]);
	});

	test("no two runs share a tick, so each source has an invocation to itself", () => {
		for (const t of [...WINTER, ...SUMMER]) {
			const d = due(t);
			if (d.length > 1) throw new Error(`${new Date(t).toISOString()}: ${d.map((x) => x.source.name).join(", ")}`);
		}
	});

	test("runs follow Pacific clock time through daylight saving", () => {
		const at = (iso: string) => due(Date.parse(iso)).map((d) => d.source.name);
		// 05:45 Pacific is 13:45 UTC in winter and 12:45 in summer.
		expect(at("2027-01-05T13:45:00Z")).toEqual(["hevy"]);
		expect(at("2027-07-06T12:45:00Z")).toEqual(["hevy"]);
		expect(at("2027-07-06T13:45:00Z")).toEqual([]);
	});

	test("each source runs as often as it says", () => {
		const count = (name: string, job?: string) => WINTER.flatMap((t) => due(t)).filter((d) => d.source.name === name && d.run.job === job).length;
		expect(count("music")).toBe(7 * 24);
		for (const daily of ["github", "bike", "pageviews", "amc", "hevy"]) expect(count(daily)).toBe(7);
		expect(count("volo")).toBe(2);
		// Tue, Wed, Fri 17:00–21:00 and Thu 14:00–18:00 (17 ticks each), Sat 11:00–16:00 (21).
		expect(count("hevy", "recent")).toBe(4 * 17 + 21);
	});

	test("the morning runs come before the site's nightly pull (14:00 UTC), winter and summer", () => {
		for (const t of [...WINTER, ...SUMMER]) {
			const utc = new Date(t).getUTCHours() * 60 + new Date(t).getUTCMinutes();
			for (const d of due(t)) if (d.source.snapshot && d.run.snapshot !== false && !d.run.every) expect([d.source.name, utc < 14 * 60]).toEqual([d.source.name, true]);
		}
	});
});

describe("input helpers", () => {
	test("wholeNumber: default when missing or empty, clamped above max, refused below min or not whole", () => {
		const n = (v: unknown) => wholeNumber(v, "n", { min: 2, max: 10, dflt: 5 });
		expect([n(undefined), n(""), n("3"), n(7), n("11")]).toEqual([5, 5, 3, 7, 10]);
		for (const bad of ["1", "1.5", "x", null, -3]) expect(() => n(bad)).toThrow("n is a whole number from 2 to 10");
	});

	test("enumOf: default when missing or empty, else one of the values", () => {
		expect(enumOf(undefined, "by", ["day", "week"], "day")).toBe("day");
		expect(enumOf("", "by", ["day", "week"], "day")).toBe("day");
		expect(enumOf("week", "by", ["day", "week"], "day")).toBe("week");
		expect(() => enumOf("month", "by", ["day", "week", "year"], "day")).toThrow('by is "day", "week" or "year"');
	});
});
