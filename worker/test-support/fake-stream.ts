// A stand-in for the SDK's `client.beta.messages.stream`, for tests only
// (nothing in the Worker imports it): each request plays one scripted step
// as the raw events the API streams, text a few characters at a time, and
// keeps what it was sent, how far it got and whether it was stopped.

import type Anthropic from "@anthropic-ai/sdk";
import type { MessageStream, StreamMessage } from "../src/ai/claude";
import { REGISTRY } from "../src/capabilities";

type Block = Anthropic.Beta.BetaTextBlock | Anthropic.Beta.BetaToolUseBlock;

export interface Step {
	content?: Block[];
	/** Default: "tool_use" when there's a tool call, else "end_turn". */
	stop_reason?: Anthropic.Beta.BetaStopReason;
	usage?: Partial<Anthropic.Beta.BetaUsage>;
	model?: string;
	/** Characters per text delta. */
	chunk?: number;
	/** After this many events, the stream goes quiet until it's stopped. */
	hangAfter?: number;
	/** The request fails before any event. */
	error?: Error;
}

export const text = (t: string) => ({ type: "text", text: t, citations: null }) as Anthropic.Beta.BetaTextBlock;
export const use = (name: string, input: unknown, id = `toolu_${name}`) => ({ type: "tool_use", id, name, input }) as Anthropic.Beta.BetaToolUseBlock;
/** A capability's call as the model makes it now (the registry's
 *  `toolUse`: a verb, for rides), its id still the capability's. */
export const useOf = (name: string, input: Record<string, unknown>, id = `toolu_${name}`) => {
	const t = REGISTRY.toolUse(REGISTRY.call(name, input, "2099-12-31") ?? { name, input });
	if (!t) throw new Error(`no tool for ${name}`);
	return use(t.name, t.input, id);
};

/** Each step as the raw events of one streamed message. */
function events(s: Step, msg: Anthropic.Beta.BetaMessage): Anthropic.Beta.BetaRawMessageStreamEvent[] {
	const out: object[] = [{ type: "message_start", message: { ...msg, content: [], stop_reason: null } }];
	(s.content ?? []).forEach((b, index) => {
		if (b.type === "text") {
			out.push({ type: "content_block_start", index, content_block: { type: "text", text: "", citations: null } });
			const n = s.chunk ?? 7;
			for (let i = 0; i < b.text.length; i += n) out.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: b.text.slice(i, i + n) } });
		} else if (b.type === "tool_use") {
			out.push({ type: "content_block_start", index, content_block: { ...b, input: {} } });
			out.push({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
		} else out.push({ type: "content_block_start", index, content_block: b });
		out.push({ type: "content_block_stop", index });
	});
	out.push({ type: "message_delta", delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage: { output_tokens: msg.usage?.output_tokens ?? null } });
	out.push({ type: "message_stop" });
	return out as Anthropic.Beta.BetaRawMessageStreamEvent[];
}

export function fakeStream(...steps: Step[]) {
	const sent: Parameters<StreamMessage>[0][] = [];
	/** Per request: events it served, and whether it was stopped. */
	const served: number[] = [];
	const total: number[] = [];
	const aborted: boolean[] = [];
	const stream: StreamMessage = (params) => {
		const i = sent.push(structuredClone(params)) - 1;
		const s = steps[i];
		if (!s) throw new Error("no more steps");
		if (s.error) throw s.error;
		const content = s.content ?? [];
		const msg = {
			id: `msg_${i}`,
			type: "message",
			role: "assistant",
			model: s.model ?? "claude-sonnet-5-5",
			content,
			stop_reason: s.stop_reason ?? (content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn"),
			stop_sequence: null,
			usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...s.usage },
		} as Anthropic.Beta.BetaMessage;
		const evs = events(s, msg);
		served[i] = 0;
		total[i] = evs.length;
		aborted[i] = false;
		let wake = () => {};
		const stopped = new Promise<void>((r) => (wake = r));
		let settle: { ok: (m: Anthropic.Beta.BetaMessage) => void; fail: (e: Error) => void };
		const final = new Promise<Anthropic.Beta.BetaMessage>((ok, fail) => (settle = { ok, fail }));
		async function* play() {
			for (const e of evs) {
				if (aborted[i]) return;
				if (s.hangAfter !== undefined && served[i]! >= s.hangAfter) {
					await stopped;
					return;
				}
				await Promise.resolve();
				served[i]!++;
				yield e;
			}
			settle.ok(msg);
		}
		const it = play();
		const out: MessageStream = {
			[Symbol.asyncIterator]: () => it,
			finalMessage: () => final,
			abort() {
				if (aborted[i]) return;
				aborted[i] = true;
				wake();
				settle.fail(new Error("aborted"));
			},
		};
		return out;
	};
	return { stream, sent, served, total, aborted };
}
