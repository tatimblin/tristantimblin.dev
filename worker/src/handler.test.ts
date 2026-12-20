import { describe, expect, test } from "bun:test";
import type { AskEvent } from "@whois/chat-protocol/events";
import { NO_ANSWER, NOT_ON } from "./core/ask";
import { allowedOrigin, BUSY, FRESH_START, handle, MAX_BODY, MAX_CONVERSATION_TURNS, options, signingKey, SLOW_DOWN, stream, TOO_LONG, type Connect, type Env } from "./handler";
import { Ledger } from "./budget/ledger";
import { memoryStore } from "../test-support/memory-store";
import { SPENT, UNREACHABLE, type BudgetNamespace } from "./budget/gate";
import { memoryLoader } from "./core/source";
import { importKey, MAX_AGE_MS, sign } from "./core/transcript";
import type { SignedState } from "@whois/chat-protocol/transcript";
import { fakeStream, text, use, useOf } from "../test-support/fake-stream";
import { rideStub } from "../test-support/data-stub";
import { events } from "../test-support/events";
import { memorySessions } from "../test-support/memory-session";
import { fresh, LOCK_MS, newSessionId, type SessionRecord } from "./session/core";

const src = memoryLoader(() => "", {
	rpc: rideStub("date,rides,distance,duration\n2026-12-10,10,20.0,7200\n2026-12-11,11,22.5,8000\n"),
	live: { spotify: async () => ({ playing: true, track: "New Slang", artists: "The Shins" }) },
});
/** A question, as the page sends it: POST /ask with JSON. */
const post = (q: string, init: RequestInit = {}) => new Request("https://w/ask", { method: "POST", body: JSON.stringify({ q }), ...init });

describe("handle", () => {
	test("POST /ask streams NDJSON", async () => {
		const res = await handle(post("how far have you biked"), {}, { load: src });
		expect(res.headers.get("content-type")).toStartWith("application/x-ndjson");
		const ev = await events(res);
		expect(ev.map((e) => e.type)).toEqual(["start", "tool", "tool", "widget", "doodle", "text", "suggest", "done"]);
	});
	test("a bad event never goes out: the answer ends with an error instead", async () => {
		// A track that isn't a string makes a widget that fails its schema.
		const bad = memoryLoader(() => "", { live: { spotify: async () => ({ playing: true, track: 5 }) } });
		const ev = await events(await handle(post("what are you listening to"), {}, { load: bad }));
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
		const ev = await events(await handle(post("did you ride today"), {}, { load: src }));
		expect(ev[1]).toEqual({ type: "text", id: "t1", delta: NOT_ON });
	});
	test("bad requests", async () => {
		expect((await handle(new Request("https://w/ask?q=hi"), {}, { load: src })).status).toBe(405);
		expect((await handle(new Request("https://w/opening"), {}, { load: src })).status).toBe(404);
		expect((await handle(new Request("https://w/ask", { method: "POST", body: "{}" }), {}, { load: src })).status).toBe(400);
		expect((await handle(new Request("https://w/ask", { method: "POST", body: "not json" }), {}, { load: src })).status).toBe(400);
		expect((await handle(new Request("https://w/ask", { method: "POST", body: JSON.stringify({ q: "x".repeat(201) }) }), {}, { load: src })).status).toBe(413);
		expect((await handle(new Request("https://w/ask", { method: "DELETE" }), {}, { load: src })).status).toBe(405);
		expect((await handle(new Request("https://w/elsewhere"), {}, { load: src })).status).toBe(404);
	});
	test("OPTIONS: the preflight for a JSON POST (and the theme card's PUT)", async () => {
		const res = await handle(
			new Request("https://w/ask", {
				method: "OPTIONS",
				headers: { origin: "https://tristantimblin.dev", "access-control-request-method": "POST", "access-control-request-headers": "content-type" },
			}),
			{},
			{ load: src },
		);
		expect(res.status).toBe(204);
		expect(res.headers.get("access-control-allow-origin")).toBe("https://tristantimblin.dev");
		expect(res.headers.get("access-control-allow-methods")).toBe("GET, POST, PUT");
		expect(res.headers.get("access-control-allow-headers")).toBe("content-type");
		expect(res.headers.get("access-control-max-age")).toBe("86400");
		const evil = await handle(new Request("https://w/ask", { method: "OPTIONS", headers: { origin: "https://evil.example" } }), {}, { load: src });
		expect(evil.headers.get("access-control-allow-origin")).toBeNull();
	});
	test("CORS for the site, its previews and localhost only", async () => {
		const res = await handle(post("help", { headers: { origin: "https://tristantimblin.dev" } }), {}, { load: src });
		expect(res.headers.get("access-control-allow-origin")).toBe("https://tristantimblin.dev");
		expect(allowedOrigin("https://abc123.tristantimblin.pages.dev")).toBe("https://abc123.tristantimblin.pages.dev");
		expect(allowedOrigin("http://localhost:4321")).toBe("http://localhost:4321");
		expect(allowedOrigin("https://evil.example")).toBeNull();
		expect(allowedOrigin("https://tristantimblin.dev.evil.example")).toBeNull();
		expect(allowedOrigin(null)).toBeNull();
	});
});

/** The Budget Durable Object in memory: the real ledger, called as by RPC
 *  (async), with every call kept. `down` makes every call fail. */
function fakeBudget(capMicros = 2_000_000, o: { down?: boolean } = {}) {
	const store = memoryStore();
	const ledger = new Ledger(store, capMicros);
	const calls: string[] = [];
	const ns: BudgetNamespace = {
		getByName: (name) => {
			calls.push(`getByName:${name}`);
			const call = async <T>(what: string, f: () => T) => {
				calls.push(what);
				if (o.down) throw new Error("Durable Object unreachable");
				return f();
			};
			return {
				reserve: (id, est) => call("reserve", () => ledger.reserve(id, est)),
				settle: (id, actual) => call("settle", () => ledger.settle(id, actual)),
				status: () => call("status", () => ledger.status()),
			};
		},
	};
	return { ns, calls, ledger, store };
}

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

describe("the model switch (CLAUDE_MODEL)", () => {
	// A typed question on a fake stream: the model its request named, and
	// the log lines. Keyed, so local dev's made-up key (tested below) isn't
	// made here first.
	const modelOf = async (env: Env) => {
		const fake = fakeStream({ content: [text("Hi.")] });
		const lines: string[] = [];
		await events(
			await handle(
				post("hello"),
				{ AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test", CHAT_SIGNING_KEY: "k", BUDGET: fakeBudget().ns, ...env },
				{
					load: src,
					connect: () => fake.stream,
					log: (l) => lines.push(l),
				},
			),
		);
		return { sent: fake.sent[0]!, logged: lines.map((l) => JSON.parse(l)).filter((l) => l.event === "claude_model") };
	};
	const LOCAL = "http://127.0.0.1:4321";

	test("unset: Sonnet 5.5, with the refusal fallback", async () => {
		const { sent, logged } = await modelOf({});
		expect(sent.model).toBe("claude-sonnet-5-5");
		expect(sent.fallbacks).toBe("default");
		expect(logged).toEqual([]);
	});
	test("local dev: Haiku 5.5, low effort, no fallback beta or param", async () => {
		const { sent } = await modelOf({ SITE_URL: LOCAL, CLAUDE_MODEL: "claude-haiku-5-5" });
		expect(sent.model).toBe("claude-haiku-5-5");
		expect(sent.output_config).toEqual({ effort: "low" });
		expect(sent.betas).toBeUndefined();
		expect(sent.fallbacks).toBeUndefined();
	});
	test("production's SITE_URL: ignored and logged, unless ALLOW_CLAUDE_MODEL is \"true\"", async () => {
		const prod = { SITE_URL: "https://tristantimblin.dev", CLAUDE_MODEL: "claude-haiku-5-5" };
		const off = await modelOf(prod);
		expect(off.sent.model).toBe("claude-sonnet-5-5");
		expect(off.logged).toEqual([{ event: "claude_model", cid: expect.any(String), turn: 1, ignored: "claude-haiku-5-5", reason: "not_local", using: "claude-sonnet-5-5" }]);
		expect((await modelOf({ ...prod, ALLOW_CLAUDE_MODEL: "yes" })).sent.model).toBe("claude-sonnet-5-5");
		expect((await modelOf({ ...prod, ALLOW_CLAUDE_MODEL: "true" })).sent.model).toBe("claude-haiku-5-5");
		expect((await modelOf({ CLAUDE_MODEL: "claude-haiku-5-5" })).sent.model).toBe("claude-sonnet-5-5");
	});
	test("a model outside the list is never sent, even locally", async () => {
		const { sent, logged } = await modelOf({ SITE_URL: LOCAL, ALLOW_CLAUDE_MODEL: "true", CLAUDE_MODEL: "claude-opus-5-5" });
		expect(sent.model).toBe("claude-sonnet-5-5");
		expect(logged[0]).toMatchObject({ ignored: "unknown", using: "claude-sonnet-5-5" });
		expect(JSON.stringify(logged)).not.toContain("opus");
	});
});

describe("the per-visitor limit", () => {
	// Claude's requests fail (offline), so a question that gets through ends
	// in NO_ANSWER; one that's capped gets SLOW_DOWN.
	const ON: Env = { AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test", BUDGET: fakeBudget().ns };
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
		(await events(await handle(post(q, { headers: { "cf-connecting-ip": ip } }), env, { load: src, connect: offline })))[1];
	const said = (text: string) => ({ type: "text", id: "t1", delta: text });
	const slow = { type: "limit", reason: "rate", text: SLOW_DOWN };

	test("caps typed questions per IP", async () => {
		const ASK_LIMIT = limiter(1);
		const env: Env = { ...ON, ASK_LIMIT };
		expect(await askAs(env, "did you ride today")).toEqual(said(NO_ANSWER));
		expect(await askAs(env, "and yesterday")).toEqual(slow);
		expect(await askAs(env, "and yesterday", "198.51.100.2")).toEqual(said(NO_ANSWER));
		expect(ASK_LIMIT.seen).toEqual(["203.0.113.7", "203.0.113.7", "198.51.100.2"]);
	});
	test("suggestions, an empty question and the AI being off never count", async () => {
		const ASK_LIMIT = limiter(0);
		expect((await askAs({ ...ON, ASK_LIMIT }, "how far have you biked?"))!.type).toBe("tool");
		expect((await askAs({ ...ON, ASK_LIMIT }, ""))!.type).toBe("text");
		expect(await askAs({ ASK_LIMIT }, "did you ride today")).toEqual(said(NOT_ON));
		expect(ASK_LIMIT.seen).toEqual([]);
	});
	test("a limiter that breaks lets the question through, logged without the IP or the question", async () => {
		const ASK_LIMIT = { limit: async () => { throw new Error("down"); } };
		const lines: string[] = [];
		const res = await handle(post("did you ride today", { headers: { "cf-connecting-ip": "203.0.113.7" } }), { ...ON, ASK_LIMIT }, { load: src, connect: offline, log: (l) => lines.push(l) });
		expect((await events(res))[1]).toEqual(said(NO_ANSWER));
		const line = lines.find((l) => l.includes('"rate_limit"'))!;
		expect(JSON.parse(line)).toMatchObject({ event: "rate_limit", error: "unreachable" });
		for (const secret of ["203.0.113.7", "did you ride"]) expect(line).not.toContain(secret);
	});
});

describe("POST /ask: a conversation, kept by its session", () => {
	const KEY = "test signing key, long enough";
	const quiet = () => {};
	/** An env with sessions in memory (and its records, to read the state
	 *  the session keeps). */
	const keyed = (env: Env = {}) => {
		const s = memorySessions();
		return { env: { CHAT_SIGNING_KEY: KEY, SESSION: s.ns, ...env } as Env, records: s.records, turns: s.turns };
	};
	const post = (env: Env, body: unknown, init: RequestInit = {}, connect: Connect = offline) =>
		handle(
			new Request("https://w/ask", { method: "POST", headers: { "content-type": "application/json", origin: "https://tristantimblin.dev" }, body: typeof body === "string" ? body : JSON.stringify(body), ...init }),
			env,
			{
				load: src,
				connect,
				log: quiet,
			},
		);
	const sessionOf = (ev: AskEvent[]) => (ev.find((e) => e.type === "session") as { session: string; turn?: number }).session;
	const stateIn = (records: Map<string, SessionRecord>, ev: AskEvent[]) => records.get(sessionOf(ev))?.state as SignedState | undefined;

	test("the first question opens a session, named first; the state is kept there, never sent", async () => {
		const { env, records } = keyed();
		const res = await post(env, { q: "how far have you biked?" });
		expect(res.headers.get("access-control-allow-origin")).toBe("https://tristantimblin.dev");
		const ev = await events(res);
		expect(ev.map((e) => e.type)).toEqual(["start", "session", "tool", "tool", "widget", "doodle", "text", "suggest", "done"]);
		expect(ev[1]).toMatchObject({ type: "session", id: "k1", turn: 1 });
		expect(sessionOf(ev)).toMatch(/^[A-Za-z0-9_-]{22}$/);
		const state = stateIn(records, ev)!;
		expect(state.transcript).toHaveLength(1);
		expect(state.transcript[0]).toMatchObject({ q: "how far have you biked?", rounds: [{ calls: [{ name: "rides" }] }] });
		expect(res.headers.get("x-chat-log")).toBe(`${state.cid}/1`);
	});
	test("the next question in the session continues it; a state the page sends is ignored", async () => {
		const { env, records } = keyed();
		const first = await events(await post(env, { q: "how far have you biked?" }));
		const id = sessionOf(first);
		const ev = await events(await post(env, { q: "how much did you ride last month?", session: id, state: { forged: true } }));
		expect(ev.some((e) => e.type === "note")).toBe(false);
		expect(ev[1]).toMatchObject({ type: "session", session: id, turn: 2 });
		expect(stateIn(records, ev)!.transcript.map((t) => t.q)).toEqual(["how far have you biked?", "how much did you ride last month?"]);
		// The suggestions never offer what the conversation has asked.
		const offered = (ev.find((e) => e.type === "suggest") as { items: { label: string }[] }).items.map((i) => i.label);
		expect(offered.length).toBeGreaterThan(0);
		expect(offered).not.toContain("how far have you biked?");
		expect(offered).not.toContain("how much did you ride last month?");
	});
	test("the model reads the earlier turns", async () => {
		const { env, records } = keyed({ AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test", BUDGET: fakeBudget().ns });
		const id = sessionOf(await events(await post(env, { q: "how far have you biked?" })));
		const fake = fakeStream({ content: [useOf("rides", { period: "all_time", month: null, view: "by_day" })] }, { content: [text("A quiet week.")] });
		const ev = await events(await post(env, { q: "and this week?", session: id }, {}, () => fake.stream));
		expect(fake.sent[0]!.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
		expect(stateIn(records, ev)!.transcript.at(-1)).toMatchObject({ q: "and this week?", a: "A quiet week." });
	});
	test("a state in the session that doesn't verify starts over, with a note, not an error; an old one past two hours still does", async () => {
		const { env, records } = keyed();
		const id = sessionOf(await events(await post(env, { q: "how far have you biked?" })));
		const first = records.get(id)!.state as SignedState;
		const forged = structuredClone(first);
		forged.transcript[0]!.a = "I've ridden to the moon.";
		for (const bad of [forged, { ...first, sig: "A".repeat(43) }, { ...first, v: 9 }, "junk"]) {
			records.set(id, { ...records.get(id)!, state: bad });
			const res = await post(env, { q: "how much did you ride last month?", session: id });
			expect(res.status).toBe(200);
			const ev = await events(res);
			expect(ev[2]).toEqual({ type: "note", id: "n1", text: FRESH_START });
			expect(stateIn(records, ev)!.transcript.map((t) => t.q)).toEqual(["how much did you ride last month?"]);
		}
		// Kept by the session, a state lasts as long as it does.
		const old = await sign(await importKey(KEY), first.transcript, Date.now() - MAX_AGE_MS - 1000);
		records.set(id, { ...records.get(id)!, state: old });
		const ev = await events(await post(env, { q: "how much did you ride last month?", session: id }));
		expect(ev.some((e) => e.type === "note")).toBe(false);
		expect(stateIn(records, ev)!.transcript).toHaveLength(2);
	});
	test("without a key in production: single-turn in its session, no state kept", async () => {
		const { env, records } = keyed({ SITE_URL: "https://tristantimblin.dev" });
		delete env.CHAT_SIGNING_KEY;
		expect(signingKey(env, quiet)).toBeNull();
		const ev = await events(await post(env, { q: "how far have you biked?" }));
		expect(ev.map((e) => e.type)).toEqual(["start", "session", "tool", "tool", "widget", "doodle", "text", "suggest", "done"]);
		expect(stateIn(records, ev)).toBeUndefined();
	});
	test("without the SESSION binding: no session, no state, every question alone", async () => {
		const ev = await events(await post({ CHAT_SIGNING_KEY: KEY }, { q: "how far have you biked?" }));
		expect(ev.map((e) => e.type)).toEqual(["start", "tool", "tool", "widget", "doodle", "text", "suggest", "done"]);
	});
	test("without a key in local dev: a random key for the isolate, logged once", async () => {
		const lines: string[] = [];
		const { env: dev, records } = keyed({ SITE_URL: "http://127.0.0.1:4321" });
		delete dev.CHAT_SIGNING_KEY;
		const a = signingKey(dev, (l) => lines.push(l));
		expect(a).not.toBeNull();
		expect(signingKey(dev, (l) => lines.push(l))).toBe(a);
		expect(lines).toHaveLength(1);
		const id = sessionOf(await events(await post(dev, { q: "how far have you biked?" })));
		const ev = await events(await post(dev, { q: "how much did you ride last month?", session: id }));
		expect(stateIn(records, ev)!.transcript).toHaveLength(2);
	});
	test("an oversized body is refused with 413, by its length or as it's read", async () => {
		const { env } = keyed();
		const big = JSON.stringify({ q: "hi", state: { pad: "x".repeat(MAX_BODY) } });
		expect((await post(env, big)).status).toBe(413);
		// No content-length: counted as it streams in.
		const body = new ReadableStream({
			start(c) {
				c.enqueue(new TextEncoder().encode(big));
				c.close();
			},
		});
		expect((await post(env, "", { body, duplex: "half" } as RequestInit)).status).toBe(413);
	});
	test("the rate limit keeps the conversation: no model, but the turn is kept", async () => {
		const { env, records } = keyed({ AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test", ASK_LIMIT: { limit: async () => ({ success: false }) } });
		const id = sessionOf(await events(await post(env, { q: "how far have you biked?" })));
		const ev = await events(await post(env, { q: "and yesterday?", session: id }));
		expect(ev[2]).toEqual({ type: "limit", reason: "rate", text: SLOW_DOWN });
		expect(stateIn(records, ev)!.transcript).toHaveLength(2);
	});
	test("busy while a turn is in flight: the session named, `busy`, nothing asked; the lock lapses", async () => {
		let now = 1_000_000;
		const s = memorySessions({ now: () => now });
		const env: Env = { CHAT_SIGNING_KEY: KEY, SESSION: s.ns };
		const id = sessionOf(await events(await post(env, { q: "how far have you biked?" })));
		// Another turn holds it (its Worker is still streaming).
		await s.ns.getByName(id).begin("hello?", undefined, true);
		const ev = await events(await post(env, { q: "how much did you ride last month?", session: id }));
		expect(ev.map((e) => e.type)).toEqual(["start", "session", "busy", "done"]);
		expect(ev[1]).toMatchObject({ session: id });
		expect(ev[1]).not.toHaveProperty("turn");
		expect(ev[2]).toEqual({ type: "busy", text: BUSY });
		expect((s.records.get(id)!.state as SignedState).transcript).toHaveLength(1);
		// Its Worker died: past the deadline the next question takes the session.
		now += LOCK_MS + 1;
		const again = await events(await post(env, { q: "how much did you ride last month?", session: id }));
		expect(again[1]).toMatchObject({ session: id, turn: 3 });
		expect(s.turns.get(id)!.get(2)).toMatchObject({ q: "hello?", done: true, cut: true });
		expect((s.records.get(id)!.state as SignedState).transcript).toHaveLength(2);
	});
	test("TURN_LIMIT is checked first: over it, a limit line, and no turn begun or session made; the IP never logged", async () => {
		const s = memorySessions();
		const keys: string[] = [];
		let ok = true;
		const TURN_LIMIT = { limit: async ({ key }: { key: string }) => (keys.push(key), { success: ok }) };
		const env: Env = { CHAT_SIGNING_KEY: KEY, SESSION: s.ns, TURN_LIMIT };
		const ip = { headers: { "cf-connecting-ip": "203.0.113.9", origin: "https://tristantimblin.dev" } };
		const id = sessionOf(await events(await post(env, { q: "how far have you biked?" }, ip)));
		ok = false;
		const lines: string[] = [];
		const res = await handle(new Request("https://w/ask", { method: "POST", ...ip, body: JSON.stringify({ q: "how far have you biked?", session: id }) }), env, { load: src, log: (l) => lines.push(l) });
		expect((await events(res)).map((e) => e.type)).toEqual(["start", "limit", "done"]);
		expect(s.records.get(id)?.last).toBe(1);
		await events(await post(env, { q: "help" }, ip));
		expect(s.records.size).toBe(1);
		expect(keys).toEqual(["203.0.113.9", "203.0.113.9", "203.0.113.9"]);
		// Unreachable: fails open, logged without the IP.
		const down: Env = { ...env, TURN_LIMIT: { limit: async () => { throw new Error("down"); } } };
		const ev = await events(await handle(new Request("https://w/ask", { method: "POST", ...ip, body: JSON.stringify({ q: "help" }) }), down, { load: src, log: (l) => lines.push(l) }));
		expect(ev[1]).toMatchObject({ type: "session" });
		expect(lines.join("\n")).toContain('"limit":"turns"');
		expect(lines.join("\n")).not.toContain("203.0.113.9");
	});
	test("the asking page's tag goes on its turn; one that isn't a tag is dropped", async () => {
		const s = memorySessions();
		const env: Env = { CHAT_SIGNING_KEY: KEY, SESSION: s.ns };
		const id = sessionOf(await events(await post(env, { q: "help", from: "page-tag-abc123" })));
		expect(s.turns.get(id)!.get(1)!.from).toBe("page-tag-abc123");
		await events(await post(env, { q: "help", session: id, from: "<script>" }));
		expect(s.turns.get(id)!.get(2)).not.toHaveProperty("from");
	});
	test("a throw after the turn began, before its stream: the session is let go at once, not at the lock's deadline", async () => {
		const s = memorySessions();
		const env: Env = { CHAT_SIGNING_KEY: KEY, SESSION: s.ns };
		const id = sessionOf(await events(await post(env, { q: "how far have you biked?" })));
		const broken = { forLog: () => { throw new Error("no loader"); } };
		const res = await handle(new Request("https://w/ask", { method: "POST", body: JSON.stringify({ q: "help", session: id }) }), env, { load: broken, log: quiet }).catch((e: Error) => e);
		expect(res).toBeInstanceOf(Error);
		expect(s.records.get(id)?.lock).toBeUndefined();
		expect(s.turns.get(id)!.get(2)).toMatchObject({ done: true });
		const next = await events(await post(env, { q: "how much did you ride last month?", session: id }));
		expect(next[1]).toMatchObject({ type: "session", turn: 3 });
	});
	test("every turn is relayed to the open pages and kept for replay: GET /session/<id> returns them", async () => {
		const told: { id: string; m: unknown }[] = [];
		const s = memorySessions(undefined, (m, id) => told.push({ id, m }));
		const env: Env = { CHAT_SIGNING_KEY: KEY, SESSION: s.ns };
		const ev = await events(await post(env, { q: "how far have you biked?" }));
		const id = sessionOf(ev);
		const turnMsgs = told.filter((t) => t.id === id).map((t) => t.m as { type: string; n: number; start?: boolean; end?: boolean; events: AskEvent[] });
		expect(turnMsgs[0]).toMatchObject({ type: "turn", n: 1, q: "how far have you biked?", events: [], start: true });
		expect(turnMsgs.at(-1)).toMatchObject({ type: "turn", n: 1, q: "how far have you biked?", events: [], end: true });
		// Every event the page draws, none of the frame, never the state.
		const relayedTypes = turnMsgs.flatMap((m) => m.events.map((e) => e.type));
		expect(relayedTypes).toEqual(["tool", "tool", "widget", "doodle", "text", "suggest"]);
		const got = await handle(new Request(`https://w/session/${id}`, { headers: { origin: "https://tristantimblin.dev" } }), env, { load: src });
		const v = (await got.json()) as { turns: { n: number; q: string; done: boolean; events: AskEvent[] }[] };
		expect(v.turns).toHaveLength(1);
		expect(v.turns[0]).toMatchObject({ n: 1, q: "how far have you biked?", done: true });
		// Kept compact: the tool line once, done.
		expect(v.turns[0]!.events.map((e) => e.type)).toEqual(["tool", "widget", "doodle", "text", "suggest"]);
		expect(v.turns[0]!.events[0]).toMatchObject({ type: "tool", state: "done" });
	});
});

describe("the visitor leaving stops the model", () => {
	const ON: Env = { AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test", CHAT_SIGNING_KEY: "k", BUDGET: fakeBudget().ns };
	const hanging = () => fakeStream({ content: [text("I've ridden")], hangAfter: 2 });
	test("the response stream cancelled (the client hung up)", async () => {
		const fake = hanging();
		const res = await handle(new Request("https://w/ask", { method: "POST", body: JSON.stringify({ q: "how far?" }) }), ON, { load: src, connect: () => fake.stream, log: () => {} });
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
		const res = await handle(req, ON, { load: src, connect: () => fake.stream, log: () => {} });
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

describe("the daily budget", () => {
	const KEY = "test signing key, long enough";
	/** Sessions in memory, shared by every test here (each asks in its own). */
	const sessions = memorySessions();
	const ON = (budget?: BudgetNamespace): Env => ({ AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test", CHAT_SIGNING_KEY: KEY, SESSION: sessions.ns, ...(budget ? { BUDGET: budget } : {}) });
	const post = (env: Env, body: unknown, connect: Connect, log: (l: string) => void = () => {}, waitUntil?: (p: Promise<unknown>) => void) =>
		handle(new Request("https://w/ask", { method: "POST", headers: { "cf-connecting-ip": "203.0.113.7", "user-agent": "Secret/1.0" }, body: JSON.stringify(body) }), env, { load: src, connect, log, waitUntil });
	/** A fake connect; made() counts the model requests it got. */
	const counting = (steps: Parameters<typeof fakeStream>) => {
		const fake = fakeStream(...steps);
		return { connect: (() => fake.stream) as Connect, fake, made: () => fake.sent.length };
	};
	const sessionOf = (ev: AskEvent[]) => (ev.find((e) => e.type === "session") as { session: string }).session;
	const stateOf = (ev: AskEvent[]) => sessions.records.get(sessionOf(ev))?.state as SignedState | undefined;

	test("within budget: reserved before the model, settled with what it cost, one line logged", async () => {
		const b = fakeBudget();
		const m = counting([{ content: [useOf("rides", { period: "all_time", month: null, view: "total" })], usage: { input_tokens: 1000, output_tokens: 50 } }, { content: [text("A while.")], usage: { input_tokens: 1200, output_tokens: 20 } }]);
		const lines: string[] = [];
		const waits: Promise<unknown>[] = [];
		const ev = await events(await post(ON(b.ns), { q: "how far have I gone?" }, m.connect, (l) => lines.push(l), (p) => waits.push(p)));
		await Promise.all(waits);
		expect(ev.some((e) => e.type === "limit")).toBe(false);
		expect(m.fake.sent).toHaveLength(2);
		expect(b.calls).toEqual(["getByName:global", "reserve", "settle"]);
		// 2,200 in at $2 and 70 out at $10.
		expect(b.ledger.status()).toMatchObject({ spentMicros: 5_100, reservedMicros: 0 });
		const budget = lines.map((l) => JSON.parse(l)).filter((l) => l.event === "budget");
		expect(budget).toEqual([{ event: "budget", cid: expect.stringMatching(/^[A-Za-z0-9_-]{16}$/), turn: 1, reservedMicros: 200_000, actualMicros: 5_100, remainingMicros: 1_994_900 }]);
	});
	test("refused: a limit line, no model call, the suggestions", async () => {
		const b = fakeBudget(100_000);
		const m = counting([{ content: [text("never")] }]);
		const lines: string[] = [];
		const ev = await events(await post(ON(b.ns), { q: "how far have I gone?" }, m.connect, (l) => lines.push(l)));
		expect(m.made()).toBe(0);
		expect(ev.map((e) => e.type)).toEqual(["start", "session", "limit", "suggest", "done"]);
		expect(ev[2]).toEqual({ type: "limit", reason: "budget", text: SPENT });
		expect(stateOf(ev)!.transcript[0]!.a).toBe(SPENT);
		expect(lines.map((l) => JSON.parse(l)).find((l) => l.event === "budget")).toMatchObject({ refused: true, turn: 1, remainingMicros: 100_000 });
	});
	test("at the cap, suggestions still answer, and never touch the budget", async () => {
		const b = fakeBudget(0);
		const m = counting([]);
		const ev = await events(await post(ON(b.ns), { q: "how far have you biked?" }, m.connect));
		expect(ev.map((e) => e.type)).toEqual(["start", "session", "tool", "tool", "widget", "doodle", "text", "suggest", "done"]);
		expect(b.calls).toEqual([]);
		expect(m.made()).toBe(0);
	});
	test("the Durable Object unreachable, or unbound: fail closed for the model, logged; suggestions answer", async () => {
		for (const ns of [fakeBudget(2_000_000, { down: true }).ns, undefined]) {
			const m = counting([{ content: [text("never")] }]);
			const lines: string[] = [];
			const ev = await events(await post(ON(ns), { q: "how far have I gone?" }, m.connect, (l) => lines.push(l)));
			expect(m.made()).toBe(0);
			expect(ev[2]).toEqual({ type: "limit", reason: "budget", text: UNREACHABLE });
			expect(lines.map((l) => JSON.parse(l)).find((l) => l.event === "budget")).toMatchObject({ error: "unreachable" });
			const fixed = await events(await post(ON(ns), { q: "how far have you biked?" }, m.connect));
			expect(fixed.map((e) => e.type)).toContain("widget");
		}
	});
	test("a reservation is settled even when the visitor leaves mid-answer", async () => {
		const b = fakeBudget();
		const fake = fakeStream({ content: [text("I've ridden")], hangAfter: 2, usage: { input_tokens: 500 } });
		const waits: Promise<unknown>[] = [];
		const res = await post(ON(b.ns), { q: "how far?" }, () => fake.stream, () => {}, (p) => waits.push(p));
		const reader = res.body!.getReader();
		// start, then the session: the model is asked once the next is wanted.
		await reader.read();
		await reader.read();
		while (!fake.sent.length) await new Promise((r) => setTimeout(r, 1));
		await new Promise((r) => setTimeout(r, 5));
		await reader.cancel();
		while (!waits.length) await new Promise((r) => setTimeout(r, 1));
		await Promise.all(waits);
		expect(b.calls).toEqual(["getByName:global", "reserve", "settle"]);
		// 500 in at $2, and no message_delta before it hung, so the whole
		// max_tokens (2,000) out at $10.
		expect(b.ledger.status()).toMatchObject({ reservedMicros: 0, spentMicros: 21_000 });
	});
	test("a conversation's turn cap: past it, typed questions get the limit line; suggestions still answer", async () => {
		const b = fakeBudget();
		const k = await importKey(KEY);
		/** A session whose conversation has had `turns` turns. */
		const withTurns = async (turns: number) => {
			const id = newSessionId();
			sessions.records.set(id, { ...fresh(Date.now()), state: await sign(k, [], Date.now(), { cid: "abcdefghijklmnop", turns }) });
			return id;
		};
		const long = await withTurns(MAX_CONVERSATION_TURNS);
		const m = counting([{ content: [text("never")] }]);
		const ev = await events(await post(ON(b.ns), { q: "and yesterday?", session: long }, m.connect));
		expect(m.made()).toBe(0);
		expect(b.calls).toEqual([]);
		expect(ev[2]).toEqual({ type: "limit", reason: "turns", text: TOO_LONG });
		expect(stateOf(ev)).toMatchObject({ cid: "abcdefghijklmnop", turns: MAX_CONVERSATION_TURNS + 1 });
		const fixed = await events(await post(ON(b.ns), { q: "how far have you biked?", session: long }, m.connect));
		expect(fixed.map((e) => e.type)).toContain("widget");
		// One turn short of it, the model still answers.
		const almost = await withTurns(MAX_CONVERSATION_TURNS - 1);
		const ok = counting([{ content: [text("Hello there.")] }]);
		const ev2 = await events(await post(ON(b.ns), { q: "hello", session: almost }, ok.connect));
		expect(ok.made()).toBe(1);
		expect(ev2.some((e) => e.type === "limit")).toBe(false);
	});
	test("logs: every line carries the conversation's cid and the turn, stable across turns; never an IP, user agent or question", async () => {
		const b = fakeBudget();
		const lines: string[] = [];
		const questions = ["how far have I gone this year?", "and what about the week before that?"];
		let state: SignedState | undefined;
		let session: string | undefined;
		for (const q of questions) {
			const m = counting([{ content: [useOf("rides", { period: "all_time", month: null, view: "total" })] }, { content: [text("A while.")] }]);
			const waits: Promise<unknown>[] = [];
			const ev = await events(await post(ON(b.ns), { q, ...(session ? { session } : {}) }, m.connect, (l) => lines.push(l), (p) => waits.push(p)));
			await Promise.all(waits);
			session = sessionOf(ev);
			state = stateOf(ev);
		}
		// A refused state logs under the new conversation it starts.
		sessions.records.set(session!, { ...sessions.records.get(session!)!, state: { ...state!, sig: "A".repeat(43) } });
		await events(await post(ON(b.ns), { q: "how far have you biked?", session }, offline, (l) => lines.push(l)));
		const logs = lines.map((l) => JSON.parse(l));
		const events_ = new Set(logs.map((l) => l.event));
		for (const e of ["claude_usage", "claude_reply", "budget", "chat_state"]) expect(events_).toContain(e);
		for (const l of logs) {
			expect(l.cid).toMatch(/^[A-Za-z0-9_-]{16}$/);
			expect(typeof l.turn).toBe("number");
		}
		const first = logs.filter((l) => l.turn === 1 && l.event !== "chat_state");
		const second = logs.filter((l) => l.turn === 2);
		expect(first.length).toBeGreaterThan(0);
		expect(second.length).toBeGreaterThan(0);
		expect(new Set([...first, ...second].map((l) => l.cid)).size).toBe(1);
		expect(state!.cid).toBe(first[0]!.cid);
		expect(logs.find((l) => l.event === "chat_state")!.cid).not.toBe(state!.cid);
		const all = lines.join("\n");
		for (const q of questions) expect(all).not.toContain(q);
		expect(all).not.toContain("203.0.113.7");
		expect(all).not.toContain("Secret/1.0");
	});
	test("chat_data lines from a per-request loader carry the conversation too", async () => {
		const lines: string[] = [];
		const load = {
			forLog: (log: (l: string) => void) => {
				const inner = src;
				return (async (s: Parameters<typeof inner>[0]) => {
					log(JSON.stringify({ event: "chat_data", name: s.name, from: "test" }));
					return inner(s);
				}) as typeof inner;
			},
		};
		const res = await handle(new Request("https://w/ask", { method: "POST", body: JSON.stringify({ q: "how far have you biked?" }) }), { CHAT_SIGNING_KEY: KEY }, { load, connect: offline, log: (l) => lines.push(l) });
		await events(res);
		const data = lines.map((l) => JSON.parse(l)).filter((l) => l.event === "chat_data");
		expect(data.length).toBeGreaterThan(0);
		expect(data[0]).toMatchObject({ event: "chat_data", cid: expect.stringMatching(/^[A-Za-z0-9_-]{16}$/), turn: 1 });
	});
	test("GET /budget: spent and cap in USD for the token's holder, a 404 for anyone else", async () => {
		const b = fakeBudget(2_000_000);
		b.ledger.reserve("x", 200_000);
		b.ledger.settle("x", 420_000);
		const env: Env = { BUDGET: b.ns, BUDGET_READ_TOKEN: "read-token-123" };
		const get = (e: Env, auth?: string) => handle(new Request("https://w/budget", auth ? { headers: { authorization: auth } } : {}), e, { load: src });
		const ok = await get(env, "Bearer read-token-123");
		expect(ok.status).toBe(200);
		expect(await ok.json()).toEqual({ spentUsd: 0.42, capUsd: 2 });
		expect(ok.headers.get("access-control-allow-origin")).toBeNull();
		expect((await get(env, "Bearer wrong")).status).toBe(404);
		expect((await get(env)).status).toBe(404);
		expect((await get({ BUDGET: b.ns }, "Bearer ")).status).toBe(404);
		expect((await get({ ...env, BUDGET: fakeBudget(1, { down: true }).ns }, "Bearer read-token-123")).status).toBe(503);
	});
});
