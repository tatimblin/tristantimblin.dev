import { describe, expect, test } from "bun:test";
import { decodeEvents, type AskEvent } from "./core/events";
import { NO_ANSWER, NOT_ON } from "./core/ask";
import { allowedOrigin, FRESH_START, handle, MAX_BODY, options, signingKey, SLOW_DOWN, stream, type Connect, type Env } from "./handler";
import { memoryLoader } from "./core/source";
import { importKey, MAX_AGE_MS, sign, type SignedState } from "./core/transcript";
import { fakeStream, text, use } from "./ai/fake-stream";

const src = memoryLoader(() => "date,rides,distance,duration\n2026-12-10,10,20.0,7200\n2026-12-11,11,22.5,8000\n", {
	live: { spotify: async () => ({ playing: true, track: "New Slang", artists: "The Shins" }) },
});
const events = async (res: Response) => {
	const out: AskEvent[] = [];
	for await (const e of decodeEvents(res.body!)) out.push(e);
	return out;
};

describe("handle", () => {
	test("GET /ask streams NDJSON", async () => {
		const res = await handle(new Request("https://w/ask?q=how+far+have+you+biked"), {}, src);
		expect(res.headers.get("content-type")).toStartWith("application/x-ndjson");
		const ev = await events(res);
		expect(ev.map((e) => e.type)).toEqual(["start", "tool", "tool", "widget", "doodle", "text", "done"]);
	});
	test("a bad event never goes out: the answer ends with an error instead", async () => {
		// A track that isn't a string makes a widget that fails its schema.
		const bad = memoryLoader(() => "", { live: { spotify: async () => ({ playing: true, track: 5 }) } });
		const ev = await events(await handle(new Request("https://w/ask?q=what+are+you+listening+to"), {}, bad));
		expect(ev.map((e) => e.type)).toEqual(["start", "tool", "tool", "error", "done"]);
	});
	test("a core that throws before start still sends start, then the error", async () => {
		const ev = await events(
			stream(
				(async function* (): AsyncGenerator<AskEvent> {
					throw new Error("x");
				})(),
				{},
			),
		);
		expect(ev).toEqual([
			{ type: "start", v: 2, id: "m1" },
			{ type: "error", text: "Something broke on my end." },
			{ type: "done" },
		]);
	});
	test("a typed question with the AI off says so", async () => {
		const ev = await events(await handle(new Request("https://w/ask?q=did+you+ride+today"), {}, src));
		expect(ev[1]).toEqual({ type: "text", id: "t1", delta: NOT_ON });
	});
	test("bad requests", async () => {
		expect((await handle(new Request("https://w/opening", { method: "POST", body: "{}" }), {}, src)).status).toBe(405);
		expect((await handle(new Request("https://w/ask", { method: "POST", body: "{}" }), {}, src)).status).toBe(400);
		expect((await handle(new Request("https://w/ask", { method: "POST", body: "not json" }), {}, src)).status).toBe(400);
		expect((await handle(new Request("https://w/ask", { method: "POST", body: JSON.stringify({ q: "x".repeat(201) }) }), {}, src)).status).toBe(413);
		expect((await handle(new Request("https://w/ask?q=" + "x".repeat(201)), {}, src)).status).toBe(413);
		expect((await handle(new Request("https://w/ask", { method: "DELETE" }), {}, src)).status).toBe(405);
		expect((await handle(new Request("https://w/elsewhere"), {}, src)).status).toBe(404);
	});
	test("OPTIONS: the preflight for a JSON POST", async () => {
		const res = await handle(
			new Request("https://w/ask", {
				method: "OPTIONS",
				headers: { origin: "https://tristantimblin.dev", "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
			}),
			{},
			src,
		);
		expect(res.status).toBe(204);
		expect(res.headers.get("access-control-allow-origin")).toBe("https://tristantimblin.dev");
		expect(res.headers.get("access-control-allow-methods")).toBe("GET, POST");
		expect(res.headers.get("access-control-allow-headers")).toBe("content-type");
		expect(res.headers.get("access-control-max-age")).toBe("86400");
		const evil = await handle(new Request("https://w/ask", { method: "OPTIONS", headers: { origin: "https://evil.example" } }), {}, src);
		expect(evil.headers.get("access-control-allow-origin")).toBeNull();
	});
	test("GET /opening", async () => {
		expect((await events(await handle(new Request("https://w/opening"), {}, src))).map((e) => e.type)).toEqual([
			"start", "heading", "text", "suggest", "done",
		]);
	});
	test("CORS for the site, its previews and localhost only", async () => {
		const res = await handle(new Request("https://w/ask?q=help", { headers: { origin: "https://tristantimblin.dev" } }), {}, src);
		expect(res.headers.get("access-control-allow-origin")).toBe("https://tristantimblin.dev");
		expect(allowedOrigin("https://abc123.tristantimblin.pages.dev")).toBe("https://abc123.tristantimblin.pages.dev");
		expect(allowedOrigin("http://localhost:4321")).toBe("http://localhost:4321");
		expect(allowedOrigin("https://evil.example")).toBeNull();
		expect(allowedOrigin("https://tristantimblin.dev.evil.example")).toBeNull();
		expect(allowedOrigin(null)).toBeNull();
	});
});

// Never the real SDK: a key that reaches it would make a live request.
const offline: Connect = () => () => {
	throw new Error("no network in tests");
};

test("options: AI off means no model, key or not", () => {
	expect(options({}, offline)).toEqual({});
	expect(options({ ANTHROPIC_API_KEY: "sk-test" }, offline)).toEqual({});
	expect(options({ AI_ENABLED: "false", ANTHROPIC_API_KEY: "sk-test" }, offline)).toEqual({});
});

test("options: AI on without a key means no model", () => {
	expect(options({ AI_ENABLED: "true" }, offline)).toEqual({});
	expect(options({ AI_ENABLED: "true", ANTHROPIC_API_KEY: "" }, offline)).toEqual({});
});

test("options: AI on with a key means Claude, connected with that key", () => {
	const keys: string[] = [];
	const opts = options({ AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test" }, (key) => (keys.push(key), offline(key)));
	expect(Object.keys(opts)).toEqual(["model"]);
	expect(keys).toEqual(["sk-test"]);
});

describe("the per-visitor limit", () => {
	// Claude's requests fail (offline), so a question that gets through ends
	// in NO_ANSWER; one that's capped gets SLOW_DOWN.
	const ON: Env = { AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test" };
	const limiter = (allow: number) => {
		const seen: string[] = [];
		return {
			seen,
			limit: async ({ key }: { key: string }) => {
				seen.push(key);
				return { success: seen.filter((k) => k === key).length <= allow };
			},
		};
	};
	const askAs = async (env: Env, q: string, ip = "203.0.113.7") =>
		(await events(await handle(new Request(`https://w/ask?q=${encodeURIComponent(q)}`, { headers: { "cf-connecting-ip": ip } }), env, src, offline)))[1];
	const said = (text: string) => ({ type: "text", id: "t1", delta: text });

	test("caps typed questions per IP", async () => {
		const ASK_LIMIT = limiter(1);
		const env: Env = { ...ON, ASK_LIMIT };
		expect(await askAs(env, "did you ride today")).toEqual(said(NO_ANSWER));
		expect(await askAs(env, "and yesterday")).toEqual(said(SLOW_DOWN));
		expect(await askAs(env, "and yesterday", "198.51.100.2")).toEqual(said(NO_ANSWER));
		expect(ASK_LIMIT.seen).toEqual(["203.0.113.7", "203.0.113.7", "198.51.100.2"]);
	});
	test("suggestions, an empty question and the AI being off never count", async () => {
		const ASK_LIMIT = limiter(0);
		expect((await askAs({ ...ON, ASK_LIMIT }, "how far have you biked?"))!.type).toBe("tool");
		expect((await askAs({ ...ON, ASK_LIMIT }, ""))!.type).toBe("heading");
		expect(await askAs({ ASK_LIMIT }, "did you ride today")).toEqual(said(NOT_ON));
		expect(ASK_LIMIT.seen).toEqual([]);
	});
	test("a limiter that breaks lets the question through", async () => {
		const ASK_LIMIT = { limit: async () => { throw new Error("down"); } };
		expect(await askAs({ ...ON, ASK_LIMIT }, "did you ride today")).toEqual(said(NO_ANSWER));
	});
});

describe("POST /ask: a conversation", () => {
	const KEYED: Env = { CHAT_SIGNING_KEY: "test signing key, long enough" };
	const quiet = () => {};
	const post = (env: Env, body: unknown, init: RequestInit = {}, connect: Connect = offline) =>
		handle(
			new Request("https://w/ask", { method: "POST", headers: { "content-type": "application/json", origin: "https://tristantimblin.dev" }, body: typeof body === "string" ? body : JSON.stringify(body), ...init }),
			env,
			src,
			connect,
			quiet,
		);
	const stateOf = (ev: AskEvent[]) => (ev.find((e) => e.type === "state") as { state: SignedState } | undefined)?.state;

	test("a suggestion by POST answers, and ends with a signed state holding the turn", async () => {
		const res = await post(KEYED, { q: "how far have you biked?" });
		expect(res.headers.get("access-control-allow-origin")).toBe("https://tristantimblin.dev");
		const ev = await events(res);
		expect(ev.map((e) => e.type)).toEqual(["start", "tool", "tool", "widget", "doodle", "text", "state", "done"]);
		const state = stateOf(ev)!;
		expect(state.transcript).toHaveLength(1);
		expect(state.transcript[0]).toMatchObject({ q: "how far have you biked?", rounds: [{ calls: [{ name: "rides" }] }] });
	});
	test("the next POST carries it, and the state grows by a turn", async () => {
		const first = stateOf(await events(await post(KEYED, { q: "how far have you biked?" })))!;
		const ev = await events(await post(KEYED, { q: "how much did you ride last month?", state: first }));
		expect(ev.some((e) => e.type === "note")).toBe(false);
		expect(stateOf(ev)!.transcript.map((t) => t.q)).toEqual(["how far have you biked?", "how much did you ride last month?"]);
	});
	test("the model reads the earlier turns", async () => {
		const first = stateOf(await events(await post(KEYED, { q: "how far have you biked?" })))!;
		const fake = fakeStream({ content: [use("rides", { month: "all", view: "by_day", weeks_ago: 0 })] }, { content: [text("A quiet week.")] });
		const ON: Env = { ...KEYED, AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test" };
		const ev = await events(await post(ON, { q: "and this week?", state: first }, {}, () => fake.stream));
		expect(fake.sent[0]!.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
		expect(stateOf(ev)!.transcript.at(-1)).toMatchObject({ q: "and this week?", a: "A quiet week." });
	});
	test("a state that doesn't verify starts over, with a note, not an error", async () => {
		const first = stateOf(await events(await post(KEYED, { q: "how far have you biked?" })))!;
		const forged = structuredClone(first);
		forged.transcript[0]!.a = "I've ridden to the moon.";
		const old = await sign(await importKey(KEYED.CHAT_SIGNING_KEY!), first.transcript, Date.now() - MAX_AGE_MS - 1000);
		for (const bad of [forged, { ...first, sig: "A".repeat(43) }, { ...first, v: 9 }, old, "junk"]) {
			const res = await post(KEYED, { q: "how much did you ride last month?", state: bad });
			expect(res.status).toBe(200);
			const ev = await events(res);
			expect(ev[1]).toEqual({ type: "note", id: "n1", text: FRESH_START });
			expect(stateOf(ev)!.transcript.map((t) => t.q)).toEqual(["how much did you ride last month?"]);
		}
	});
	test("without a key in production: single-turn, the state ignored and none sent", async () => {
		const prod: Env = { SITE_URL: "https://tristantimblin.dev" };
		expect(signingKey(prod, quiet)).toBeNull();
		const ev = await events(await post(prod, { q: "how far have you biked?", state: { anything: true } }));
		expect(ev.map((e) => e.type)).toEqual(["start", "tool", "tool", "widget", "doodle", "text", "done"]);
	});
	test("without a key in local dev: a random key for the isolate, logged once", async () => {
		const lines: string[] = [];
		const dev: Env = { SITE_URL: "http://127.0.0.1:4321" };
		const a = signingKey(dev, (l) => lines.push(l));
		expect(a).not.toBeNull();
		expect(signingKey(dev, (l) => lines.push(l))).toBe(a);
		expect(lines).toHaveLength(1);
		const first = stateOf(await events(await post(dev, { q: "how far have you biked?" })))!;
		const ev = await events(await post(dev, { q: "how much did you ride last month?", state: first }));
		expect(stateOf(ev)!.transcript).toHaveLength(2);
	});
	test("GET stays single-turn: no state", async () => {
		const ev = await events(await handle(new Request("https://w/ask?q=how+far+have+you+biked"), KEYED, src, offline, quiet));
		expect(ev.some((e) => e.type === "state")).toBe(false);
	});
	test("an oversized body is refused with 413, by its length or as it's read", async () => {
		const big = JSON.stringify({ q: "hi", state: { pad: "x".repeat(MAX_BODY) } });
		expect((await post(KEYED, big)).status).toBe(413);
		// No content-length: counted as it streams in.
		const body = new ReadableStream({
			start(c) {
				c.enqueue(new TextEncoder().encode(big));
				c.close();
			},
		});
		expect((await post(KEYED, "", { body, duplex: "half" } as RequestInit)).status).toBe(413);
	});
	test("the rate limit keeps the conversation: no model, but the state comes back", async () => {
		const first = stateOf(await events(await post(KEYED, { q: "how far have you biked?" })))!;
		const env: Env = { ...KEYED, AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test", ASK_LIMIT: { limit: async () => ({ success: false }) } };
		const ev = await events(await post(env, { q: "and yesterday?", state: first }));
		expect(ev[1]).toEqual({ type: "text", id: "t1", delta: SLOW_DOWN });
		expect(stateOf(ev)!.transcript).toHaveLength(2);
	});
});

describe("the visitor leaving stops the model", () => {
	const ON: Env = { AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test", CHAT_SIGNING_KEY: "k" };
	const hanging = () => fakeStream({ content: [text("I've ridden")], hangAfter: 2 });
	test("the response stream cancelled (the client hung up)", async () => {
		const fake = hanging();
		const res = await handle(new Request("https://w/ask", { method: "POST", body: JSON.stringify({ q: "how far?" }) }), ON, src, () => fake.stream, () => {});
		const reader = res.body!.getReader();
		await reader.read();
		while (!fake.sent.length) await new Promise((r) => setTimeout(r, 1));
		await new Promise((r) => setTimeout(r, 5));
		expect(fake.aborted[0]).toBe(false);
		await reader.cancel();
		expect(fake.aborted[0]).toBe(true);
	});
	test("the request's signal (Workers fire it when the client disconnects)", async () => {
		const fake = hanging();
		const ctl = new AbortController();
		const req = new Request("https://w/ask", { method: "POST", body: JSON.stringify({ q: "how far?" }), signal: ctl.signal });
		const res = await handle(req, ON, src, () => fake.stream, () => {});
		const reader = res.body!.getReader();
		await reader.read();
		const pending = reader.read();
		while (!fake.sent.length) await new Promise((r) => setTimeout(r, 1));
		ctl.abort();
		await new Promise((r) => setTimeout(r, 5));
		expect(fake.aborted[0]).toBe(true);
		void pending;
	});
});
