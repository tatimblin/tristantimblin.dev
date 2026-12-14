import { readFileSync } from "node:fs";
import { describe, expect, mock, test } from "bun:test";
import { PULLS } from "../../tools/data/lib.mjs";
import { testDB } from "./db.test-helper";
import { BadInput, enumOf, type Env, wholeNumber } from "./source";
import { SOURCES } from "./sources";

// The Worker entry imports cloudflare:workers, which bun doesn't have.
mock.module("cloudflare:workers", () => ({
	WorkerEntrypoint: class {
		env: unknown;
		constructor(_ctx: unknown, env: unknown) {
			this.env = env;
		}
	},
}));
const { default: Data } = await import("./index");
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
	test("the crons in wrangler.jsonc are exactly the sources' crons", () => {
		const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
		const crons: string[] = JSON.parse(wrangler.match(/"crons":\s*(\[[^\]]*\])/)![1]!);
		expect(new Set(crons)).toEqual(new Set(SOURCES.flatMap((s) => (s.cron ? [s.cron] : []))));
	});

	test("every source with a snapshot is pulled by the nightly", () => {
		for (const s of SOURCES.filter((s) => s.snapshot)) expect(Object.keys(PULLS)).toContain(s.name);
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
