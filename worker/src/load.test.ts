import { describe, expect, test } from "bun:test";
import { REGISTRY } from "./capabilities";
import { ask } from "./core/ask";
import { checkEvent, type AskEvent } from "@whois/chat-protocol/events";
import { defineLive, memoryLoader } from "./core/source";
import { readFileSync } from "node:fs";
import { workerLoader, type WorkerLoaderOptions } from "./load";
import { rideLog } from "./sources/bike";
import { spotify } from "./sources/music";

const SITE = "https://site.test";
const FRESH = "date,rides,distance,duration\n2026-12-10,10,20.0,7200\n2026-12-11,11,22.5,8000\n";
const INDEX = readFileSync(new URL("../../src/data/posts.json", import.meta.url), "utf8");
/** The ride log as a dataset the site serves (as the posts index is): the
 *  site's path, on a file with simple rows. */
const siteLog: typeof rideLog = { ...rideLog, data: undefined };

/** A fetch that answers from `routes` (a function: thrown errors reject) and counts calls. */
function fakeFetch(answer: (url: string) => Response | Promise<Response>) {
	const calls: string[] = [];
	const f = (async (input: RequestInfo | URL) => {
		const url = String(input instanceof Request ? input.url : input);
		calls.push(url);
		return answer(url);
	}) as typeof fetch;
	return { f, calls };
}

function setup(answer: (url: string) => Response | Promise<Response>, extra: Partial<WorkerLoaderOptions> = {}) {
	const { f, calls } = fakeFetch(answer);
	const lines: string[] = [];
	let clock = 1_000_000;
	const o: WorkerLoaderOptions = {
		siteUrl: SITE,
		fetch: f,
		log: (l) => lines.push(l),
		now: () => clock,
		memo: new Map(),
		...extra,
	};
	return {
		load: workerLoader(o),
		calls,
		from: () => lines.map((l) => JSON.parse(l).from),
		lines,
		tick: (s: number) => (clock += s * 1000),
		o,
	};
}

describe("datasets", () => {
	test("fresh: read from the site's published copy, logged as site", async () => {
		const s = setup(() => new Response(FRESH, { headers: { "content-type": "text/csv" } }));
		const rows = await s.load(siteLog);
		expect(rows.at(-1)).toEqual({ date: "2026-12-11", rides: 11, miles: 22.5, seconds: 8000 });
		expect(s.calls).toEqual([`${SITE}/chat-data/bike-stats.csv`]);
		expect(s.lines.map((l) => JSON.parse(l))).toEqual([{ event: "chat_data", name: "bike-stats.csv", from: "site" }]);
	});

	test("kept in memory for the TTL, then read from the site again", async () => {
		const s = setup(() => new Response(FRESH));
		await s.load(siteLog);
		await s.load(siteLog);
		expect(s.calls.length).toBe(1);
		s.tick(rideLog.ttlSeconds + 1);
		await s.load(siteLog);
		expect(s.calls.length).toBe(2);
		expect(s.from()).toEqual(["site", "site"]);
	});

	test("an expired entry is dropped on lookup, even when the re-read fails", async () => {
		let up = true;
		const s = setup(() => (up ? new Response(FRESH) : new Response("nope", { status: 500 })));
		await s.load(siteLog);
		expect(s.o.memo!.size).toBe(1);
		s.tick(rideLog.ttlSeconds + 1);
		up = false;
		await expect(s.load(siteLog)).rejects.toThrow();
		expect(s.o.memo!.size).toBe(0);
	});

	test("an error status, a thrown fetch or a malformed file throws, and nothing is kept", async () => {
		for (const answer of [
			() => new Response("nope", { status: 404 }),
			() => {
				throw new Error("offline");
			},
			() => new Response("<!doctype html><title>404</title>"),
			() => new Response("date,rides,distance,duration\n"),
		]) {
			const s = setup(answer);
			await expect(s.load(siteLog)).rejects.toThrow();
			await expect(s.load(siteLog)).rejects.toThrow();
			expect(s.calls.length).toBe(2);
			expect(s.lines).toEqual([]);
		}
	});

	test("no SITE_URL: it throws, without a fetch", async () => {
		const s = setup(() => new Response(FRESH), { siteUrl: "" });
		await expect(s.load(siteLog)).rejects.toThrow("no SITE_URL");
		expect(s.calls).toEqual([]);
	});
});

describe("live sources", () => {
	test("Spotify is read with the Worker's fetch and vars, and a result reused for 20 seconds", async () => {
		const sse = `data: ${JSON.stringify({ track: "New Slang", artists: [{ name: "The Shins" }], playing: true })}\n\n`;
		const s = setup(() => new Response(sse), { env: { SPOTIFY_SSE_URL: "https://feed.test/" } });
		expect(await s.load(spotify)).toEqual({ playing: true, track: "New Slang", artists: "The Shins" });
		expect(s.calls).toEqual(["https://feed.test/"]);
		await s.load(spotify);
		expect(s.calls.length).toBe(1);
		s.tick(21);
		await s.load(spotify);
		expect(s.calls.length).toBe(2);
		expect(s.lines).toEqual([]);
	});

	test("a null answer isn't kept", async () => {
		let n = 0;
		const s = setup(() => new Response(""));
		const counted = defineLive<null>({ name: "x", ttlSeconds: 60, read: async () => (n++, null) });
		await s.load(counted);
		await s.load(counted);
		expect(n).toBe(2);
	});
});

describe("the datasets", () => {
	// The site publishes one dataset, the posts index
	// (src/pages/chat-data/posts.json.ts); every other the Data Worker builds.
	// A new one the site serves needs its route there too.
	test("every dataset the Data Worker doesn't build is the one the site publishes", () => {
		expect(REGISTRY.datasets.filter((d) => !d.data).map((d) => d.name)).toEqual(["posts.json"]);
	});
});

describe("capabilities answer the same on any loader", () => {
	const all = async (g: AsyncGenerator<AskEvent>) => {
		const out: AskEvent[] = [];
		for await (const e of g) out.push(checkEvent(e));
		return out;
	};
	const np = { playing: true, track: "New Slang", artists: "The Shins" };
	for (const q of REGISTRY.suggestions.map((s) => s.label)) {
		test(q, async () => {
			// The ride log from the Data Worker, the posts index from the site.
			const text = (name: string) => (name === "bike-stats.csv" ? FRESH : INDEX);
			const memory = memoryLoader(text, { live: { spotify: async () => np } });
			const sse = `data: ${JSON.stringify(np)}\n\n`;
			const data = { call: async () => Promise.reject(new Error("no RPC here")), fetch: async () => new Response(FRESH) };
			const s = setup((url) => new Response(url.startsWith(SITE) ? text(decodeURIComponent(url.slice(url.lastIndexOf("/") + 1))) : sse), { data });
			expect(await all(ask(q, s.load, { today: "2026-12-12" }))).toEqual(await all(ask(q, memory, { today: "2026-12-12" })));
		});
	}
});

describe("the registry hands run only its own sources", () => {
	test("a source a capability doesn't list fails its run", async () => {
		const load = memoryLoader(() => FRESH, { live: { spotify: async () => null } });
		const ok = await REGISTRY.run({ name: "rides", input: {} }, { load, today: "2026-12-12" });
		expect(ok.ok).toBe(true);
		const { defineCapability, defineRegistry } = await import("./core/capability");
		const { z } = await import("zod");
		const sneaky = defineCapability({
			name: "sneaky",
			topic: "t",
			hint: "h",
			description: "d",
			input: z.object({}).strict(),
			trust: "own",
			sources: [],
			ttlSeconds: 0,
			run: (_, ctx) => ctx.load(rideLog),
			toModel: () => null,
			facts: () => [],
			toText: () => "",
			toWidget: () => null,
			suggestions: [{ id: "s.x", label: "s?", input: {} }],
		});
		const out = await defineRegistry([sneaky]).run({ name: "sneaky", input: {} }, { load, today: "2026-12-12" });
		expect(out.ok).toBe(false);
	});
	test("two different sources under one name don't load", async () => {
		const { defineCapability, defineRegistry } = await import("./core/capability");
		const { z } = await import("zod");
		const cap = (name: string, src: typeof spotify) =>
			defineCapability({
				name,
				topic: "t",
				hint: "h",
				description: "d",
				input: z.object({}).strict(),
				trust: "own",
				sources: [src],
				ttlSeconds: 0,
				run: () => null,
				toModel: () => null,
				facts: () => [],
				toText: () => "",
				toWidget: () => null,
				suggestions: [{ id: `${name}.x`, label: `${name}?`, input: {} }],
			});
		expect(() => defineRegistry([cap("a", spotify), cap("b", { ...spotify })])).toThrow();
		expect(() => defineRegistry([cap("a", spotify), cap("b", spotify)])).not.toThrow();
	});
});

describe("the ride log from the Data Worker's snapshot", () => {
	/** A DATA binding whose fetch answers with `answer`, recording the URLs. */
	const binding = (answer: () => Response | Promise<Response>) => {
		const urls: string[] = [];
		return { urls, data: { call: async () => null, fetch: async (url: string) => (urls.push(url), answer()) } };
	};
	test("read from the Data Worker: no site fetch, logged as data, kept for the TTL", async () => {
		const b = binding(() => new Response(FRESH, { headers: { "content-type": "text/csv" } }));
		const s = setup(() => new Response(FRESH), { data: b.data });
		expect((await s.load(rideLog)).at(-1)!.date).toBe("2026-12-11");
		await s.load(rideLog);
		expect(b.urls).toEqual(["https://data/v1/snapshot/bike"]);
		expect(s.calls).toEqual([]);
		expect(s.lines.map((l) => JSON.parse(l))).toEqual([{ event: "chat_data", name: "bike-stats.csv", from: "data" }]);
	});
	test("an error status, a thrown fetch or a malformed answer throws: never the site", async () => {
		for (const [answer, reason] of [
			[() => new Response("no", { status: 404 }), "data HTTP 404"],
			[() => Promise.reject(new Error("down")), "down"],
			[() => new Response("<html>"), "bike-stats.csv: unexpected header"],
		] as const) {
			const s = setup(() => new Response(FRESH), { data: binding(answer).data });
			await expect(s.load(rideLog)).rejects.toThrow(reason);
			expect(s.calls).toEqual([]);
			expect(s.lines).toEqual([]);
		}
	});
	test("no binding: it throws", async () => {
		await expect(setup(() => new Response(FRESH)).load(rideLog)).rejects.toThrow("no DATA binding");
	});
});

describe("RPC sources: the Data Worker over the DATA binding", () => {
	const weeks = { through: "2026-12-11", plan: "Tuesday to Saturday", weeks: [] };
	test("called with the input, parsed, logged by name only, kept per input for its TTL", async () => {
		const calls: unknown[] = [];
		const data = { call: async (source: string, tool: string, input?: Record<string, unknown>) => (calls.push([source, tool, input]), weeks) };
		const s = setup(() => new Response("", { status: 500 }), { data });
		const { hevyWeeks } = await import("./sources/hevy");
		expect(await s.load(hevyWeeks, { weeks: 2 })).toEqual(weeks);
		expect(await s.load(hevyWeeks, { weeks: 2 })).toEqual(weeks);
		await s.load(hevyWeeks, { weeks: 3 });
		expect(calls).toEqual([
			["hevy", "weeks", { weeks: 2 }],
			["hevy", "weeks", { weeks: 3 }],
		]);
		expect(s.lines.map((l) => JSON.parse(l))).toEqual([
			{ event: "chat_data", name: "data:hevy.weeks", from: "rpc" },
			{ event: "chat_data", name: "data:hevy.weeks", from: "rpc" },
		]);
	});
	test("no binding, or an answer that doesn't fit: it throws", async () => {
		const { hevyWeeks } = await import("./sources/hevy");
		await expect(setup(() => new Response("")).load(hevyWeeks, { weeks: 2 })).rejects.toThrow("no DATA binding");
		const odd = setup(() => new Response(""), { data: { call: async () => ({ through: "yesterday" }) } });
		await expect(odd.load(hevyWeeks, { weeks: 2 })).rejects.toThrow();
		await expect(memoryLoader(() => "")(hevyWeeks, { weeks: 2 })).rejects.toThrow("no Data Worker");
	});
});
