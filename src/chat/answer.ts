// Availability: draws a Worker answer into its turn, and says so when the
// Worker can't be reached. If the request fails before drawing anything, the
// answer is UNREACHABLE (the next question tries again); if it fails
// partway, what was drawn stays, with a note. An answer that says the
// session is busy (someone else on the link is asking) draws nothing: the
// page waits for that turn and asks again (client.ts).

import type { AskEvent } from "@whois/chat-protocol/events";
import type { Turn } from "./transcript";

/** What a question gets when the Worker can't be reached. */
export const UNREACHABLE = "I couldn't reach my server just now. Try again in a minute.";

/** How an answer went: whole, not (failed, refused for a limit, broke
 *  off), or not asked at all because another turn holds the session. */
export type Drawn = "ok" | "failed" | "busy";

/** Draws `events` into `turn`. `stopped`: the page was torn down, so
 *  nothing more is drawn. `see` is shown every event first (the session,
 *  the theme card: look.ts). Resolves how it went: the prompt's status
 *  (status.ts), or busy. */
export async function drawAnswer(
	turn: Pick<Turn, "drawn" | "draw" | "note" | "reset">,
	events: AsyncIterable<AskEvent>,
	stopped: () => boolean,
	see?: (e: AskEvent) => void,
): Promise<Drawn> {
	try {
		let ok = true;
		for await (const e of events) {
			if (stopped()) return ok ? "ok" : "failed";
			see?.(e);
			if (e.type === "busy") return "busy";
			if (e.type === "error" || e.type === "limit") ok = false;
			await turn.draw(e);
		}
		return ok ? "ok" : "failed";
	} catch {
		if (stopped()) return "failed";
		if (turn.drawn) turn.note("(the answer broke off)");
		else {
			turn.reset();
			await turn.draw({ type: "error", text: UNREACHABLE });
		}
		return "failed";
	}
}
