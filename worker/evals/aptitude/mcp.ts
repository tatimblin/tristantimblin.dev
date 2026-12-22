// /chat's tools as an MCP stdio server, for headless Claude Code (aptitude):
// the production tool definitions, answered from the evals' stub data
// (chat.ts). A minimal JSON-RPC 2.0 server over newline-delimited stdio: no
// SDK dependency for four methods.
//
//   bun worker/evals/aptitude/mcp.ts
//
// Environment (the fixture's .mcp.json sets them):
//   CHAT_TODAY   "YYYY-MM-DD": the day the tools answer on (default: today,
//                Pacific, as the Worker).
//   CHAT_EMPTY   comma-separated stub tools that answer nothing ("spotify",
//                "amc.upcoming"), as a golden case's `stub.empty`.
//   CHAT_SHOW    "true": results list their blocks and show swaps the cards
//                (CHAT_SHOW on, core/offers.ts); tools.json then has show.
//   CHAT_TOOLS   a JSON file of tool definitions to serve instead of
//                production's, relative to the working directory (a lean
//                variant for an A/B). Unset, or the file missing: production's.

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { unfit } from "../../src/core/capability";
import { pacificToday, session, toolDefs, type ToolDef } from "./chat";

const today = process.env.CHAT_TODAY || pacificToday();
const empty = (process.env.CHAT_EMPTY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const file = process.env.CHAT_TOOLS ? resolve(process.cwd(), process.env.CHAT_TOOLS) : null;
const defs: ToolDef[] = file && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as ToolDef[]) : toolDefs(today, process.env.CHAT_SHOW === "true");
const show = process.env.CHAT_SHOW === "true";
const tools = session(today, empty, undefined, show);

type Id = string | number | null;
const send = (msg: Record<string, unknown>) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
const reply = (id: Id, result: unknown) => send({ id, result });
const fail = (id: Id, code: number, message: string) => send({ id, error: { code, message } });

async function handle(m: { id?: Id; method?: string; params?: Record<string, unknown> }) {
	const id = m.id ?? null;
	const isRequest = m.id !== undefined;
	switch (m.method) {
		case "initialize":
			return reply(id, {
				protocolVersion: typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : "2025-06-18",
				capabilities: { tools: {} },
				serverInfo: { name: "chat", version: "0.1.0" },
			});
		case "ping":
			return reply(id, {});
		case "tools/list":
			return reply(id, { tools: defs.map((d) => ({ name: d.name, description: d.description, inputSchema: d.input_schema })) });
		case "tools/call": {
			const name = String(m.params?.name ?? "");
			if (!defs.some((d) => d.name === name)) return fail(id, -32602, `unknown tool ${name}`);
			try {
				const a = await tools.call(name, m.params?.arguments ?? {});
				return reply(id, { content: [{ type: "text", text: a.text }], isError: a.isError });
			} catch {
				// run throws only for a call that doesn't parse, answered above.
				return reply(id, { content: [{ type: "text", text: unfit(name) }], isError: true });
			}
		}
		default:
			// Notifications (initialized, cancelled) need no answer.
			if (isRequest) fail(id, -32601, `method not found: ${m.method}`);
	}
}

const rl = createInterface({ input: process.stdin });
let queue = Promise.resolve();
rl.on("line", (line) => {
	if (!line.trim()) return;
	let m: Parameters<typeof handle>[0];
	try {
		m = JSON.parse(line);
	} catch {
		return fail(null, -32700, "parse error");
	}
	// In order: a call sees the calls before it, as a round's results do.
	queue = queue.then(async () => void (await handle(m))).catch((e) => console.error(e));
});
rl.on("close", () => void queue.then(() => process.exit(0)));
console.error(`chat MCP: ${defs.length} tools, today ${today}${empty.length ? `, empty ${empty.join(",")}` : ""}${file ? `, tools from ${file}` : ""}`);
