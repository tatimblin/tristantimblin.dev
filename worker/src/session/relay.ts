// A turn's answer, relayed to its session as it streams, so every page on
// the link draws it live (do.ts sends each batch down their sockets) and a
// page opening the link later replays it.
//
// The answer's events pass through untouched, but for the signed `state`,
// which the session keeps (finish) and nothing else sees. Each one the
// pages draw is batched (`start`, `done` and the `session` event are the
// turn's frame, not its content): a batch goes when it has RELAY_MAX
// events or its first has waited RELAY_MS, so a model's run of small text
// deltas is a handful of calls, not hundreds, and a tool line that then
// runs for seconds still shows at once. Batches go one at a time, in
// order. Then, however the answer ended (whole, broken, or the asker gone),
// the turn is finished: its lock let go, and its state kept if it has one.

import type { AskEvent } from "@whois/chat-protocol/events";
import type { SessionStub } from "./port";

/** A batch's most events, and its first event's longest wait. */
export const RELAY_MAX = 32;
export const RELAY_MS = 120;

/** What isn't drawn: the turn's frame, and the state. */
const FRAME = new Set<AskEvent["type"]>(["start", "done", "session", "state"]);

export async function* relayed(
	events: AsyncIterable<AskEvent>,
	stub: Pick<SessionStub, "relay" | "finish">,
	n: number,
	waitUntil?: (p: Promise<unknown>) => void,
): AsyncGenerator<AskEvent> {
	let batch: AskEvent[] = [];
	let timer: ReturnType<typeof setTimeout> | undefined;
	let chain: Promise<unknown> = Promise.resolve();
	const flush = () => {
		clearTimeout(timer);
		timer = undefined;
		if (!batch.length) return;
		const b = batch;
		batch = [];
		// One at a time, in order; a batch lost to the network is lost to
		// the replay too, never to the asker.
		chain = chain.then(() => stub.relay(n, b)).catch(() => {});
	};
	let state: unknown;
	try {
		for await (const e of events) {
			if (e.type === "state") {
				state = e.state;
				continue;
			}
			if (!FRAME.has(e.type)) {
				batch.push(e);
				if (batch.length >= RELAY_MAX) flush();
				else timer ??= setTimeout(flush, RELAY_MS);
			}
			yield e;
		}
	} finally {
		flush();
		const done = chain.then(() => stub.finish(n, state)).catch(() => {});
		waitUntil?.(done);
		await done;
	}
}
