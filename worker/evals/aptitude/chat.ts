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
import { DECLINE_TOOL, DeclineInput, type TurnContext } from "../../src/core/capability";
import type { Ran } from "../../src/core/ask";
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

/** The production tool definitions for a day (the rides tool's month list
 *  runs through today's month). */
export const toolDefs = (today: string): ToolDef[] => apiTools(today) as unknown as ToolDef[];

/** The day the Worker would answer on: Pacific, as the stub's. */
export const pacificToday = () => localDate(new Date());

/** The golden set's data for a day: the repo's ride log and posts index. */
export const evalData = (today: string): Data => makeData(readFileSync(DEFAULT_DATA, "utf8"), today);

/** converse.ts's words for what isn't a capability's own result. */
export const DECLINED = "Declined: the visitor was shown the fixed answer listing what I know.";
const UNFIT = (name: string) => `That call didn't fit ${name}'s input, so it didn't run.`;
/** Production ends the turn on `about` with the fixed help answer and never
 *  hands the model a result; a headless session needs one, so it says so. */
export const HELP_SHOWN = "Shown: the fixed help answer (who I am and what I can answer).";

/** One call's answer as the model reads it. */
export interface Answer {
	text: string;
	isError: boolean;
	/** The registry's outcome, when a capability ran. */
	ran?: Ran;
}

/** A session's tools: each call runs against the stub data, seeing the
 *  calls before it (quote checks against what writing read). `empty`: the
 *  stub tools that answer nothing ("spotify", "amc.upcoming"), as a golden
 *  case's `stub.empty`. */
export function session(today: string, empty: string[] = [], data: Data = evalData(today)) {
	const load = dataLoader(data, stubLive(empty), empty.length ? empty : undefined);
	const ran: Ran[] = [];
	let line = 0;
	async function call(name: string, input: unknown): Promise<Answer> {
		if (name === "about") return { text: HELP_SHOWN, isError: false };
		if (name === DECLINE_TOOL.name) {
			const r = DeclineInput.safeParse(input);
			return r.success ? { text: DECLINED, isError: false } : { text: UNFIT(name), isError: true };
		}
		const parsed = REGISTRY.call(name, input, today);
		if (!parsed) return { text: UNFIT(name), isError: true };
		const turn: TurnContext = { ran: ran.map((r) => ({ name: r.call.name, ok: r.ok, result: r.result })), history: [] };
		const out = { ...(await REGISTRY.run(parsed, { load, today, turn })), line: `c${++line}` };
		ran.push(out);
		return { text: out.content, isError: !out.ok, ran: out };
	}
	return { call, ran };
}
