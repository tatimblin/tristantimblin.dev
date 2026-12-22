import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { BUSY, handle, type Env } from "./handler";
import { events } from "../test-support/events";
import { memoryLoader } from "./core/source";
import { memorySessions } from "../test-support/memory-session";
import { newSessionId } from "./session/core";
import { agentCard } from "./agent-card";
import { REGISTRY } from "./capabilities";
import { fakeStream, text, use } from "../test-support/fake-stream";
import { rideStub, stubLive } from "../test-support/data-stub";
import { Ledger } from "./budget/ledger";
import { memoryStore } from "../test-support/memory-store";
import type { BudgetNamespace } from "./budget/gate";

const load = memoryLoader(() => "");
const rpc = (body: unknown) => new Request("https://ask.example/a2a", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const send = (text: string, contextId?: string, id: string | number = 1) =>
	rpc({ jsonrpc: "2.0", id, method: "message/send", params: { message: { kind: "message", role: "user", messageId: "m1", parts: [{ kind: "text", text }], ...(contextId ? { contextId } : {}) } } });
type Result = { result: { kind: string; role: string; contextId: string; parts: { kind: string; text?: string; data?: { kind: string; data: unknown; text?: string } }[]; metadata: { link?: string; session?: { view: { theme: string } } } } };

describe("A2A", () => {
	test("message/send answers as /ask does, in a session whose link it gives", async () => {
		const { ns, records } = memorySessions();
		const env: Env = { SESSION: ns, CHAT_SIGNING_KEY: "test-key" };
		const res = await handle(send("theme matcha"), env, { load });
		expect(res.headers.get("access-control-allow-origin")).toBe("*");
		const { result } = (await res.json()) as Result;
		expect(result.kind).toBe("message");
		expect(result.role).toBe("agent");
		expect(result.parts[0]).toEqual({ kind: "text", text: "Switched to matcha. It stays on this link for 24 hours." });
		expect(result.parts[1]!.data!.kind).toBe("theme");
		expect(result.metadata.link).toBe(`https://tristantimblin.dev/?s=${result.contextId}`);
		expect(result.metadata.session!.view.theme.name).toBe("matcha");
		expect(records.get(result.contextId)?.view.theme.name).toBe("matcha");
		// The session keeps the agent's conversation.
		expect(records.get(result.contextId)?.state).toBeDefined();
	});
	test("a card@1 goes as a data part: its kind, its frame and its text", async () => {
		const { ns } = memorySessions();
		const index = readFileSync(new URL("../../src/data/posts.json", import.meta.url), "utf8");
		const posts = memoryLoader((name) => (name === "posts.json" ? index : ""));
		const res = await handle(send("what have you written lately?"), { SESSION: ns, CHAT_SIGNING_KEY: "test-key" }, { load: posts });
		const { result } = (await res.json()) as Result;
		const card = result.parts[1]!.data as { kind: string; v: number; data: { title: string; parts: { type: string }[] }; text: string };
		expect([card.kind, card.v, card.data.title, card.data.parts.map((p) => p.type)]).toEqual(["card", 1, "writing · latest", ["rows"]]);
		expect(card.text).toStartWith("writing · latest: ");
	});
	test("show's swap: only the final card goes, one part a card, none for one removed", async () => {
		const { ns } = memorySessions();
		const ledger = new Ledger(memoryStore(), 2_000_000);
		const BUDGET: BudgetNamespace = { getByName: () => ({ reserve: async (id, est) => ledger.reserve(id, est), settle: async (id, a) => ledger.settle(id, a), status: async () => ledger.status() }) };
		const fake = fakeStream({ content: [use("stats", { source: "rides", metric: "miles", by: "total" }, "toolu_1"), use("now", { source: "music" }, "toolu_2")] }, { content: [text("A good week."), use("show", { ids: ["rides.week"] }, "toolu_3")] });
		const env: Env = { SESSION: ns, CHAT_SIGNING_KEY: "test-key", AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test", CHAT_SHOW: "true", BUDGET };
		const rides = memoryLoader(() => "", { rpc: rideStub("date,rides,distance,duration\n2026-12-01,10,50.0,9000\n2026-12-11,12,61.5,11000\n"), live: stubLive() });
		const res = await handle(send("how was your week?"), env, { load: rides, connect: () => fake.stream, log: () => {} });
		const { result } = (await res.json()) as Result;
		const cards = result.parts.slice(1).map((p) => (p.data as { data: { title: string } }).data.title);
		expect([result.parts[0]!.text, cards]).toEqual(["A good week.", ["bay wheels · last 7 days"]]);
	});
	test("the contextId names the session: the same one carries on", async () => {
		const { ns, records } = memorySessions();
		const env: Env = { SESSION: ns, CHAT_SIGNING_KEY: "test-key" };
		const first = (await (await handle(send("theme sky"), env, { load })).json()) as Result;
		const id = first.result.contextId;
		const again = (await (await handle(send("help", id), env, { load })).json()) as Result;
		expect(again.result.contextId).toBe(id);
		expect(again.result.metadata.session!.view.theme.name).toBe("sky");
		expect(records.size).toBe(1);
	});
	test("an agent and a page on one id are one conversation: the page's follow-up reads the agent's turn, and the turns replay", async () => {
		const { ns, records } = memorySessions();
		const env: Env = { SESSION: ns, CHAT_SIGNING_KEY: "test-key" };
		const id = ((await (await handle(send("how far have you biked?"), env, { load })).json()) as Result).result.contextId;
		const page = await events(await handle(new Request("https://w/ask", { method: "POST", headers: { origin: "https://tristantimblin.dev" }, body: JSON.stringify({ q: "theme night", session: id }) }), env, { load }));
		expect(page[1]).toMatchObject({ type: "session", session: id, turn: 2 });
		const state = records.get(id)!.state as { transcript: { q: string }[] };
		expect(state.transcript.map((t) => t.q)).toEqual(["how far have you biked?", "theme night"]);
		// And the agent's next message carries on from the page's.
		const again = (await (await handle(send("help", id), env, { load })).json()) as Result;
		expect(again.result.metadata.session!.view.theme.name).toBe("night");
		const replay = (await (await handle(new Request(`https://w/session/${id}`, { headers: { origin: "https://tristantimblin.dev" } }), env, { load })).json()) as { turns: { n: number; q: string }[] };
		expect(replay.turns.map((t) => [t.n, t.q])).toEqual([
			[1, "how far have you biked?"],
			[2, "theme night"],
			[3, "help"],
		]);
	});
	test("a contextId that has expired (or never was) goes on in a new session, which the reply names", async () => {
		const { ns } = memorySessions();
		const env: Env = { SESSION: ns, CHAT_SIGNING_KEY: "test-key" };
		const gone = newSessionId();
		const { result } = (await (await handle(send("help", gone), env, { load })).json()) as Result;
		expect(result.contextId).not.toBe(gone);
		expect(result.metadata.link).toBe(`https://tristantimblin.dev/?s=${result.contextId}`);
	});
	test("busy: a message while another turn holds the session says so, and asks nothing", async () => {
		const { ns } = memorySessions();
		const env: Env = { SESSION: ns, CHAT_SIGNING_KEY: "test-key" };
		const id = newSessionId();
		await ns.getByName(id).begin("a page asking", undefined, true);
		const { result } = (await (await handle(send("help", id), env, { load })).json()) as Result;
		expect(result.contextId).toBe(id);
		expect(result.parts[0]!.text).toBe(BUSY);
	});
	test("JSON-RPC errors", async () => {
		const env: Env = {};
		const err = async (req: Request) => ((await (await handle(req, env, { load })).json()) as { error: { code: number } }).error.code;
		expect(await err(new Request("https://w/a2a", { method: "POST", body: "{" }))).toBe(-32700);
		expect(await err(rpc({ id: 1, method: "message/send" }))).toBe(-32600);
		expect(await err(rpc({ jsonrpc: "2.0", id: 1, method: "nope" }))).toBe(-32601);
		expect(await err(rpc({ jsonrpc: "2.0", id: 1, method: "message/stream" }))).toBe(-32004);
		expect(await err(rpc({ jsonrpc: "2.0", id: 1, method: "message/send", params: {} }))).toBe(-32602);
		expect(await err(send("x".repeat(201)))).toBe(-32602);
	});
	test("the agent card: every tool a skill, the endpoint the Worker's /a2a", async () => {
		const res = await handle(new Request("https://ask.example/.well-known/agent-card.json"), {}, { load });
		const card = (await res.json()) as ReturnType<typeof agentCard>;
		expect(card.url).toBe("https://ask.example/a2a");
		expect(card.protocolVersion).toBe("0.3.0");
		expect(card.skills.map((s) => s.id)).toEqual(REGISTRY.capabilities.map((c) => c.name));
		expect(card.skills.find((s) => s.id === "set_theme")!.tags).toContain("write");
	});
});
