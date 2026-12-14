import { describe, expect, mock, test } from "bun:test";
import { testDB } from "./db.test-helper";
import { BadInput, type Env } from "./source";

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
