// The site's moments without the Durable Object (do.ts): what's kept, what
// a page is sent, and the workout moment built from its session.

import { MOMENTS, type MomentKind } from "@whois/chat-protocol/moments";
import type { Widget } from "@whois/chat-protocol/cards";
import { liftingWidget } from "../capabilities/lifting";
import type { HevySession } from "../sources/hevy";

/** A moment as stored: when it happened (unix ms) and its card. */
export interface StoredMoment {
	kind: MomentKind;
	key: string;
	at: number;
	widget: Widget;
}

/** What a page is sent: the moments alive now, each with its time left. */
export type LiveMessage = { moments: (StoredMoment & { leftMs: number })[] };

const holdOf = (kind: MomentKind) => (MOMENTS[kind] as { holdMs?: number }).holdMs ?? 0;

/** The moments still alive at `now`, each with its time left. */
export const alive = (ms: StoredMoment[], now: number) =>
	ms.map((m) => ({ ...m, leftMs: m.at + holdOf(m.kind) - now })).filter((m) => m.leftMs > 0);

/** A saved workout's moment, while it ended under its hold ago: its session
 *  card, without its title (where he trains stays his). Else null. */
export function workoutMoment(id: string, s: HevySession["session"], today: string, now: number): StoredMoment | null {
	const ago = s?.endedMinutesAgo;
	if (!s || ago === null || ago === undefined || ago * 60_000 >= MOMENTS.workout.holdMs) return null;
	const widget = liftingWidget({ view: "session", today, ago: 0, s: { ...s, title: null } });
	if (!widget || Array.isArray(widget)) return null;
	return { kind: "workout", key: `workout:${id}`, at: now - ago * 60_000, widget };
}
