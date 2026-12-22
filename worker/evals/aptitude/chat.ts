// /chat's tools as the production model sees them, run on the evals' stub
// data: what the MCP server (mcp.ts) serves and what the grader (grade.ts)
// replays. Nothing here is re-derived: the definitions are claude.ts's
// `tools(today)` (names, descriptions, strict input schemas, as the API call
// sends them), and a call's answer is the registry's `run` on the golden
// set's data (data.ts `dataLoader`, the stub's Data Worker and Spotify
// track), returned as converse.ts returns it to the model: the outcome's
// `content`, an is_error result when it threw, and converse.ts's own words
// for a call that doesn't parse, a decline and the help answer.

import { readFileSync } from "node:fs";
import { localDate } from "@whois/domain/time";
import { tools as apiTools } from "../../src/ai/claude";
import { REGISTRY } from "../../src/capabilities";
import { DECLINE_TOOL, DeclineInput, SHOW_TOOL, ShowInput, unfit } from "../../src/core/capability";
import { runTools, type Ran, type Turn } from "../../src/core/ask";
import { offerBook } from "../../src/core/offers";
import { ids, type AskEvent } from "@whois/chat-protocol/events";
import { dataLoader, makeData, type Data } from "../data";
import { DEFAULT_DATA } from "../run";
import { stubLive } from "../../test-support/data-stub";

/** One tool definition as the Anthropic API call carries it. */
export interface ToolDef {
	name: string;
	description: string;
	input_schema: Record<string, unknown>;
	strict?: boolean;
}

/** The production tool definitions for a day (`show`: CHAT_SHOW on). */
export const toolDefs = (today: string, show = false): ToolDef[] => apiTools(today, REGISTRY, show) as unknown as ToolDef[];

/** The day the Worker would answer on: Pacific, as the stub's. */
export const pacificToday = () => localDate(new Date());

/** The golden set's data for a day: the repo's ride log and posts index. */
export const evalData = (today: string): Data => makeData(readFileSync(DEFAULT_DATA, "utf8"), today);

/** converse.ts's words for what isn't a capability's own result. */
export const DECLINED = "Declined: the visitor was shown the fixed answer listing what I know.";

/** One call's answer as the model reads it. */
export interface Answer {
	text: string;
	isError: boolean;
	/** The registry's outcome, when a capability ran. */
	ran?: Ran;
}

/** A session's tools: each call runs against the stub data, seeing the
 *  calls before it (quote checks against what writing read), through the
 *  Worker's own runTools, so a result reads as converse.ts hands it over
 *  and the cards draw as the page would see them (`events`). `empty`: the
 *  stub tools that answer nothing ("spotify", "amc.upcoming"), as a golden
 *  case's `stub.empty`. `show`: CHAT_SHOW on, so results list their blocks
 *  and show swaps the cards (core/offers.ts). */
export function session(today: string, empty: string[] = [], data: Data = evalData(today), show = false) {
	const load = dataLoader(data, stubLive(empty), empty.length ? empty : undefined);
	const ran: Ran[] = [];
	const events: AskEvent[] = [];
	const t: Turn = { load, today, registry: REGISTRY, id: ids(), history: [], rounds: [], ...(show ? { offers: offerBook() } : {}) };
	async function call(name: string, input: unknown): Promise<Answer> {
		if (name === DECLINE_TOOL.name) {
			const r = DeclineInput.safeParse(input);
			return r.success ? { text: DECLINED, isError: false } : { text: unfit(name), isError: true };
		}
		if (t.offers && name === SHOW_TOOL.name) {
			const p = ShowInput.safeParse(input);
			if (!p.success) return { text: unfit(name), isError: true };
			const r = t.offers.show(p.data.ids, () => t.id("w"));
			events.push(...r.events);
			return { text: r.said, isError: !r.said.startsWith("Shown") };
		}
		const u = REGISTRY.use(name, input, today);
		if (!u || !("call" in u)) return { text: unfit(name, u?.error), isError: true };
		for await (const e of runTools(t, [u.call], ran)) events.push(e);
		const out = ran.at(-1)!;
		return { text: out.content, isError: !out.ok, ran: out };
	}
	return { call, ran, events, offers: () => t.offers! };
}
