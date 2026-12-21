import { describe, expect, test } from "bun:test";
import { REGISTRY } from "./capabilities";
import { ask } from "./core/ask";
import { checkEvent, type AskEvent } from "@whois/chat-protocol/events";
import { defineLive, memoryLoader } from "./core/source";
import { readFileSync } from "node:fs";
import { workerLoader, type WorkerLoaderOptions } from "./load";
import { bikeTotals } from "./sources/bike";
import { spotify, SPOTIFY_SSE_URL } from "./sources/spotify";
import { postsIndex } from "./sources/posts";
import { dataStub } from "../test-support/data-stub";
import { cursiveStub, CURSIVE_REVIEWS_GRAPH } from "../test-support/cursive-stub";
import { CURSIVE_SEARCH_URL } from "./sources/cursive";

const SITE = "https://site.test";
const INDEX = readFileSync(new URL("../../src/data/posts.json", import.meta.url), "utf8");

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
		const s = setup(() => new Response(INDEX, { headers: { "content-type": "application/json" } }));
		const posts = await s.load(postsIndex);
		expect(posts.length).toBeGreaterThan(0);
		expect(s.calls).toEqual([`${SITE}/chat-data/posts.json`]);
		expect(s.lines.map((l) => JSON.parse(l))).toEqual([{ event: "chat_data", name: "posts.json", from: "site" }]);
	});

	test("kept in memory for the TTL, then read from the site again", async () => {
		const s = setup(() => new Response(INDEX));
		await s.load(postsIndex);
		await s.load(postsIndex);
		expect(s.calls.length).toBe(1);
		s.tick(postsIndex.ttlSeconds + 1);
		await s.load(postsIndex);
		expect(s.calls.length).toBe(2);
		expect(s.from()).toEqual(["site", "site"]);
	});

	test("an expired entry is dropped on lookup, even when the re-read fails", async () => {
		let up = true;
		const s = setup(() => (up ? new Response(INDEX) : new Response("nope", { status: 500 })));
		await s.load(postsIndex);
		expect(s.o.memo!.size).toBe(1);
		s.tick(postsIndex.ttlSeconds + 1);
		up = false;
		await expect(s.load(postsIndex)).rejects.toThrow();
		expect(s.o.memo!.size).toBe(0);
	});

	test("an error status, a thrown fetch or a malformed file throws, and nothing is kept", async () => {
		for (const answer of [
			() => new Response("nope", { status: 404 }),
			() => {
				throw new Error("offline");
			},
			() => new Response("<!doctype html><title>404</title>"),
			() => new Response('[{"slug":1}]'),
		]) {
			const s = setup(answer);
			await expect(s.load(postsIndex)).rejects.toThrow();
			await expect(s.load(postsIndex)).rejects.toThrow();
			expect(s.calls.length).toBe(2);
			expect(s.lines).toEqual([]);
		}
	});

	test("no SITE_URL: it throws, without a fetch", async () => {
		const s = setup(() => new Response(INDEX), { siteUrl: "" });
		await expect(s.load(postsIndex)).rejects.toThrow("no SITE_URL");
		expect(s.calls).toEqual([]);
	});
});

describe("live sources", () => {
	test("Spotify is read with the Worker's fetch, and a result reused for 20 seconds", async () => {
		const sse = `data: ${JSON.stringify({ track: "New Slang", artists: "The Shins", playing: true })}\n\n`;
		const s = setup(() => new Response(sse));
		expect(await s.load(spotify)).toMatchObject({ playing: true, track: "New Slang", artists: "The Shins" });
		expect(s.calls).toEqual([SPOTIFY_SSE_URL]);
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
	// (src/pages/chat-data/posts.json.ts). A new one needs its route there too.
	test("the one dataset is the one the site publishes", () => {
		expect([...REGISTRY.sources.values()].filter((s) => s.kind === "dataset").map((s) => s.name)).toEqual(["posts.json"]);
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
			// The Data Worker's stand-in over RPC, the posts index from the site.
			const data = dataStub("2026-12-12");
			const memory = memoryLoader(() => INDEX, { live: { spotify: async () => np, cursive: cursiveStub }, rpc: data });
			const sse = `data: ${JSON.stringify(np)}\n\n`;
			// Cursive's search answers its reviews graph (for the comments too,
			// which then repeat records already read and count once).
			const s = setup((url) => (url === CURSIVE_SEARCH_URL ? Response.json(CURSIVE_REVIEWS_GRAPH) : new Response(url.startsWith(SITE) ? INDEX : sse)), { data });
			expect(await all(ask(q, s.load, { today: "2026-12-12" }))).toEqual(await all(ask(q, memory, { today: "2026-12-12" })));
		});
	}
});

describe("the registry hands run only its own sources", () => {
	test("a source a capability doesn't list fails its run", async () => {
		const load = memoryLoader(() => "", { live: { spotify: async () => null }, rpc: dataStub("2026-12-12") });
		const ok = await REGISTRY.run({ name: "rides", input: { verb: "stats", metric: "miles", by: "total" } }, { load, today: "2026-12-12" });
		expect(ok.ok).toBe(true);
		const { defineCapability, defineRegistry } = await import("./core/capability");
		const { z } = await import("zod");
		const sneaky = defineCapability({
			name: "sneaky",
			topic: "t",
			tree: { name: "sneaky", emoji: "•", brief: "b" },
			description: "d",
			input: z.object({}).strict(),
			trust: "own",
			sources: [],
			ttlSeconds: 0,
			run: (_, ctx) => ctx.load(bikeTotals),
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
				tree: { name: "t", emoji: "•", brief: "b" },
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

describe("RPC sources: the Data Worker over the DATA binding", () => {
	const muscles = { from: "2026-12-05", through: "2026-12-11", groups: [] };
	test("called with the input, parsed, logged by name only, kept per input for its TTL", async () => {
		const calls: unknown[] = [];
		const data = { call: async (source: string, tool: string, input?: Record<string, unknown>) => (calls.push([source, tool, input]), muscles) };
		const s = setup(() => new Response("", { status: 500 }), { data });
		const { hevyMuscles } = await import("./sources/hevy");
		expect(await s.load(hevyMuscles, { days: 7 })).toEqual(muscles);
		expect(await s.load(hevyMuscles, { days: 7 })).toEqual(muscles);
		await s.load(hevyMuscles, { days: 14 });
		expect(calls).toEqual([
			["hevy", "muscles", { days: 7 }],
			["hevy", "muscles", { days: 14 }],
		]);
		expect(s.lines.map((l) => JSON.parse(l))).toEqual([
			{ event: "chat_data", name: "data:hevy.muscles", from: "rpc" },
			{ event: "chat_data", name: "data:hevy.muscles", from: "rpc" },
		]);
	});
	test("no binding, or an answer that doesn't fit: it throws", async () => {
		const { hevyMuscles } = await import("./sources/hevy");
		await expect(setup(() => new Response("")).load(hevyMuscles, { days: 7 })).rejects.toThrow("no DATA binding");
		const odd = setup(() => new Response(""), { data: { call: async () => ({ through: "yesterday" }) } });
		await expect(odd.load(hevyMuscles, { days: 7 })).rejects.toThrow();
		await expect(memoryLoader(() => "")(hevyMuscles, { days: 7 })).rejects.toThrow("no Data Worker");
	});
});
