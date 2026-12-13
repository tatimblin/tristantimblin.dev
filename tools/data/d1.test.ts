import { describe, expect, test } from "bun:test";
import { D1Error, d1Client, DATABASE_ID } from "./d1.mjs";

const TOKEN = "secret-token-123";

/** A fetch answering from `answers` in turn, logging each request. */
function fake(answers: (Response | Error)[]) {
	const log: { url: string; init: RequestInit }[] = [];
	const fetchFn = (async (url: string, init: RequestInit) => {
		log.push({ url, init });
		const a = answers.shift();
		if (!a) throw new Error("no more answers");
		if (a instanceof Error) throw a;
		return a;
	}) as unknown as typeof fetch;
	const sleeps: number[] = [];
	return { log, sleeps, client: d1Client({ token: TOKEN, accountId: "acct-1", fetchFn, sleep: async (ms: number) => void sleeps.push(ms) }) };
}

const ok = (result: unknown[]) => Response.json({ success: true, errors: [], messages: [], result });

describe("d1Client", () => {
	test("a query posts { sql, params } with the token and returns its rows", async () => {
		const f = fake([ok([{ results: [{ n: 1 }], success: true, meta: {} }])]);
		expect(await f.client.query("SELECT ?1 AS n", ["1"])).toEqual([{ n: 1 }]);
		expect(f.log[0]!.url).toBe(`https://api.cloudflare.com/client/v4/accounts/acct-1/d1/database/${DATABASE_ID}/query`);
		expect(f.log[0]!.init.method).toBe("POST");
		expect((f.log[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
		expect(JSON.parse(f.log[0]!.init.body as string)).toEqual({ sql: "SELECT ?1 AS n", params: ["1"] });
	});

	test("a batch posts { batch } and returns each statement's rows in order", async () => {
		const f = fake([ok([{ results: [], success: true }, { results: [{ a: 2 }], success: true }])]);
		const out = await f.client.batch([
			{ sql: "DELETE FROM t", params: [] },
			{ sql: "SELECT 2 AS a", params: [] },
		]);
		expect(out).toEqual([[], [{ a: 2 }]]);
		expect(JSON.parse(f.log[0]!.init.body as string)).toEqual({
			batch: [
				{ sql: "DELETE FROM t", params: [] },
				{ sql: "SELECT 2 AS a", params: [] },
			],
		});
		expect(await f.client.batch([])).toEqual([]);
		expect(f.log).toHaveLength(1);
	});

	test("429 and 5xx are retried with backoff, Retry-After honoured; a dropped connection too", async () => {
		const f = fake([
			new Response("slow down", { status: 429, headers: { "retry-after": "3" } }),
			new Response("oops", { status: 502 }),
			new TypeError("fetch failed"),
			ok([{ results: [{ x: 1 }], success: true }]),
		]);
		expect(await f.client.query("SELECT 1 AS x")).toEqual([{ x: 1 }]);
		expect(f.sleeps).toEqual([3000, 1000, 2000]);
	});

	test("gives up after four tries, and errors never carry the token", async () => {
		const f = fake([0, 1, 2, 3].map(() => new Response(`token ${TOKEN}`, { status: 503 })));
		const err = await f.client.query("SELECT 1").catch((e) => e);
		expect(err).toBeInstanceOf(D1Error);
		expect(err.message).toBe("D1 503");
		expect(f.log).toHaveLength(4);
		const net = fake([0, 1, 2, 3].map(() => new TypeError(`connect to ${TOKEN} failed`)));
		const e2 = await net.client.query("SELECT 1").catch((e) => e);
		expect(e2.message).not.toContain(TOKEN);
	});

	test("an API error is named by its codes; a 4xx is not retried", async () => {
		const f = fake([Response.json({ success: false, errors: [{ code: 7500, message: "no such table: nope" }], messages: [], result: null }, { status: 400 })]);
		await expect(f.client.query("SELECT * FROM nope")).rejects.toThrow("D1 400 (7500: no such table: nope)");
		expect(f.log).toHaveLength(1);
	});

	test("over 100 params is refused before a request; credentials are required", async () => {
		const f = fake([]);
		await expect(f.client.query("SELECT 1", Array.from({ length: 101 }, () => "x"))).rejects.toThrow("D1 takes 100");
		expect(f.log).toHaveLength(0);
		expect(() => d1Client({ accountId: "a" })).toThrow("CLOUDFLARE_API_TOKEN");
		expect(() => d1Client({ token: "t" })).toThrow("CLOUDFLARE_ACCOUNT_ID");
	});
});
