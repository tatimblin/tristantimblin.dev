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
 *  event first (the session, the theme card: look.ts). Resolves true for
 *  an answer that came whole, false for one that failed, was refused for a
 *  limit, or broke off: the prompt's status (status.ts). */
export async function drawAnswer(
	turn: Pick<Turn, "drawn" | "draw" | "note" | "reset">,
	events: AsyncIterable<AskEvent>,
	talk: Conversation,
	stopped: () => boolean,
	see?: (e: AskEvent) => void,
): Promise<boolean> {
	try {
		let kept = false;
		let ok = true;
		for await (const e of events) {
			if (stopped()) return ok;
			if (e.type === "error" || e.type === "limit") ok = false;
			if (e.type === "state") {
				talk.set(e.state);
				kept = true;
				continue;
			}
			see?.(e);
			await turn.draw(e);
		}
		if (!kept) talk.set(null);
		return ok;
	} catch {
		if (stopped()) return false;
		if (turn.drawn) turn.note("(the answer broke off)");
		else {
			turn.reset();
			await turn.draw({ type: "error", text: UNREACHABLE });
		}
		return false;
	}
}
