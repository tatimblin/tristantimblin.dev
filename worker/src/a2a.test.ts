import { describe, expect, test } from "bun:test";
import { handle, type Env } from "./handler";
import { memoryLoader } from "./core/source";
import { memorySessions } from "../test-support/memory-session";
import { newSessionId } from "./session/core";
import { agentCard } from "./agent-card";
import { REGISTRY } from "./capabilities";

const load = memoryLoader(() => "");
const rpc = (body: unknown) => new Request("https://ask.example/a2a", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const send = (text: string, contextId?: string, id: string | number = 1) =>
	rpc({ jsonrpc: "2.0", id, method: "message/send", params: { message: { kind: "message", role: "user", messageId: "m1", parts: [{ kind: "text", text }], ...(contextId ? { contextId } : {}) } } });
type Result = { result: { kind: string; role: string; contextId: string; parts: { kind: string; text?: string; data?: { kind: string; data: unknown } }[]; metadata: { link?: string; session?: { view: { theme: string } } } } };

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
		expect(result.metadata.link).toBe(`https://tristantimblin.dev/chat/?s=${result.contextId}`);
		expect(result.metadata.session!.view.theme.name).toBe("matcha");
		expect(records.get(result.contextId)?.view.theme.name).toBe("matcha");
		// The session keeps the agent's conversation.
		expect(records.get(result.contextId)?.agent).toBeDefined();
	});
	test("the contextId names the session: the same one carries on", async () => {
		const { ns, records } = memorySessions();
		const env: Env = { SESSION: ns, CHAT_SIGNING_KEY: "test-key" };
		const id = newSessionId();
		const first = (await (await handle(send("theme sky", id), env, { load })).json()) as Result;
		expect(first.result.contextId).toBe(id);
		const again = (await (await handle(send("help", id), env, { load })).json()) as Result;
		expect(again.result.contextId).toBe(id);
		expect(again.result.metadata.session!.view.theme.name).toBe("sky");
		expect(records.size).toBe(1);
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
