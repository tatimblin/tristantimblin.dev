import { describe, expect, test } from "bun:test";
import { decodeEvents, type AskEvent } from "./core/events";
import { NO_ANSWER, NOT_ON } from "./core/ask";
import { allowedOrigin, handle, options, SLOW_DOWN, stream, type Connect, type Env } from "./handler";
import { memoryLoader } from "./core/source";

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
		expect(ev.map((e) => e.type)).toEqual(["start", "tool", "tool", "text", "widget", "doodle", "done"]);
	});
	test("a bad event never goes out: the answer ends with an error instead", async () => {
		// A track that isn't a string makes a widget that fails its schema.
		const bad = memoryLoader(() => "", { live: { spotify: async () => ({ playing: true, track: 5 }) } });
		const ev = await events(await handle(new Request("https://w/ask?q=what+are+you+listening+to"), {}, bad));
		expect(ev.map((e) => e.type)).toEqual(["start", "tool", "tool", "text", "error", "done"]);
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
		expect((await handle(new Request("https://w/ask", { method: "POST", body: "{}" }), {}, src)).status).toBe(405);
		expect((await handle(new Request("https://w/ask?q=" + "x".repeat(201)), {}, src)).status).toBe(413);
		expect((await handle(new Request("https://w/ask", { method: "DELETE" }), {}, src)).status).toBe(405);
		expect((await handle(new Request("https://w/elsewhere"), {}, src)).status).toBe(404);
	});
	test("OPTIONS allows GET only", async () => {
		const res = await handle(new Request("https://w/ask", { method: "OPTIONS", headers: { origin: "https://tristantimblin.dev" } }), {}, src);
		expect(res.status).toBe(204);
		expect(res.headers.get("access-control-allow-methods")).toBe("GET");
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
const offline: Connect = () => async () => {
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
