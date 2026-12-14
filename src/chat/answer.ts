// Availability: draws a Worker answer into its turn, and says so when the
// Worker can't be reached. If the request fails before drawing anything, the
// answer is UNREACHABLE (the next question tries again); if it fails
// partway, what was drawn stays, with a note.

import type { AskEvent } from "@whois/chat-protocol/events";
import type { Conversation } from "./conversation";
import type { Turn } from "./transcript";

/** What a question gets when the Worker can't be reached. */
export const UNREACHABLE = "I couldn't reach my server just now. Try again in a minute.";

/** Draws `events` into `turn`, keeping each `state` event in `talk`. An
 *  answer that ends with no state drops it: the Worker refused the state,
 *  or has no key and answers one question at a time. `stopped`: the page
 *  was torn down, so nothing more is drawn. `see` is shown every other
 *  event first (the session, the theme card: look.ts); a `session` event
 *  isn't drawn. */
export async function drawAnswer(
	turn: Pick<Turn, "drawn" | "draw" | "note" | "reset">,
	events: AsyncIterable<AskEvent>,
	talk: Conversation,
	stopped: () => boolean,
	see?: (e: AskEvent) => void,
): Promise<void> {
	try {
		let kept = false;
		for await (const e of events) {
			if (stopped()) return;
			if (e.type === "state") {
				talk.set(e.state);
				kept = true;
				continue;
			}
			see?.(e);
			if (e.type === "session") continue;
			await turn.draw(e);
		}
		if (!kept) talk.set(null);
	} catch {
		if (stopped()) return;
		if (turn.drawn) return turn.note("(the answer broke off)");
		turn.reset();
		await turn.draw({ type: "error", text: UNREACHABLE });
	}
}
