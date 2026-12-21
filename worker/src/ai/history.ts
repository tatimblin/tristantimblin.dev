// Earlier turns of a conversation (core/transcript.ts) as the Anthropic
// messages that come before the newest question (ai/converse.ts).
//
// Each turn becomes, in order: the question (a user message, fenced as the
// newest one is), then per round of tools an assistant message of its
// tool_use blocks and a user message of their tool_result blocks, then an
// assistant message with the words the visitor saw. So roles alternate,
// the history starts with a user message and ends with an assistant one,
// and every tool_use has its tool_result right after it. Tool ids are made
// up from their place (`toolu_h<turn>_<round>_<call>`): stable for the same
// transcript, and never one a model makes. No thinking blocks.
//
// A call goes back as the model made it (`use`, the registry's toolUse: a
// verb's capability's call as the verb). A conversation kept before the
// tools changed shape isn't replayed at all: TRANSCRIPT_VERSION changes
// with them, and the page's state is dropped.
//
// CACHING: a cache breakpoint on the last block of the history (the last
// turn's words), so the next turn reads every earlier turn from cache. With
// the one on the system prompt that's two of the four allowed. The bytes of
// a turn never depend on what comes after it, so a turn renders the same
// in every later request, and the prefix holds until the oldest turn is
// dropped.

import type Anthropic from "@anthropic-ai/sdk";
import type { Transcript } from "@whois/chat-protocol/transcript";
import type { ToolCall } from "../core/capability";
import { fenced } from "./grounding";

/** What an answer with no words (the card alone) goes back as: the API
 *  refuses empty text. */
const NOTHING = "(no words: the card answered)";

export function historyMessages(transcript: Transcript, use: (call: ToolCall) => ToolCall = (c) => c): Anthropic.Beta.BetaMessageParam[] {
	const out: Anthropic.Beta.BetaMessageParam[] = [];
	transcript.forEach((turn, t) => {
		out.push({ role: "user", content: fenced(turn.q) });
		turn.rounds.forEach((round, r) => {
			const id = (c: number) => `toolu_h${t}_${r}_${c}`;
			const kept = round.calls.map((x, c) => ({ call: use(x), res: round.results[c]!, c }));
			out.push({
				role: "assistant",
				content: kept.map(({ call, c }) => ({ type: "tool_use" as const, id: id(c), name: call.name, input: call.input })),
			});
			out.push({
				role: "user",
				content: kept.map(({ res, c }) => ({
					type: "tool_result" as const,
					tool_use_id: id(c),
					content: res.content,
					...(res.error ? { is_error: true } : {}),
				})),
			});
		});
		out.push({ role: "assistant", content: [{ type: "text", text: turn.a.trim() || NOTHING }] });
	});
	const last = out.at(-1);
	if (last && Array.isArray(last.content)) {
		const block = last.content.at(-1) as { cache_control?: { type: "ephemeral" } } | undefined;
		if (block) block.cache_control = { type: "ephemeral" };
	}
	return out;
}

/** Every earlier tool result, as a source the number check may ground a
 *  reply in: a follow-up may restate an earlier figure. */
export const historySources = (transcript: Transcript): string[] => transcript.flatMap((t) => t.rounds.flatMap((r) => r.results.map((x) => x.content)));
