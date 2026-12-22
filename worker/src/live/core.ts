// The site's moments without the Durable Object (do.ts): what's kept, what
// a page is sent, and the workout and release moments built from their
// tools' answers.

import { agoText, isSingle, MOMENTS, type MomentKind } from "@whois/chat-protocol/moments";
import { card, type Widget } from "@whois/chat-protocol/cards";
import type { Frame } from "@whois/chat-protocol/parts/frame";
import { upgradeWidget } from "@whois/chat-protocol/parts/upgrade";
import type { GithubReleases } from "@whois/domain/github";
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

/** The moments still alive at `now`, each with its time left, and its card
 *  as of now (a release's "released 2 hours ago"), a card@1 even if it was
 *  stored as an old kind. */
export const alive = (ms: StoredMoment[], now: number) =>
	ms.map((m) => ({ ...m, widget: asOf(m, now), leftMs: m.at + holdOf(m.kind) - now })).filter((m) => m.leftMs > 0);

/** What's kept once `m` is put: `m` in place of the same key, and of any
 *  other of its kind when the kind is single (a newer release). */
export const withMoment = (ms: StoredMoment[], m: StoredMoment) => [...ms.filter((x) => x.key !== m.key && !(isSingle(m.kind) && x.kind === m.kind)), m];

/** A release card's caption: when it was published, as of `now`. */
export const releasedCaption = (at: number, now: number) => `released ${agoText(now - at)}`;

/** A moment's card as of `now`: a release's note counts from when it was
 *  published (on its figure; a stored stat@1's caption is upgraded to it). */
function asOf(m: StoredMoment, now: number): Widget {
	const w = upgradeWidget(m.widget);
	if (m.kind !== "release" || w.kind !== "card") return w;
	const f = w.data as Frame;
	return card.make({ ...f, parts: f.parts.map((p) => (p.type === "figure" ? { ...p, note: releasedCaption(m.at, now) } : p)) });
}

/** The newest release's moment, while it was published under its hold
 *  ago: its tag the headline, the repository the unit, its language, when,
 *  linked to the release. Else null. */
export function releaseMoment(r: GithubReleases["releases"][number] | undefined, now: number): StoredMoment | null {
	const at = r ? Date.parse(r.publishedAt) : NaN;
	if (!r || !Number.isFinite(at) || now - at >= MOMENTS.release.holdMs || at - now > 5 * 60_000) return null;
	const widget = card.make({
		name: "github",
		title: "GitHub · new release",
		parts: [
			{
				type: "figure",
				source: "code",
				display: r.version,
				unit: r.name,
				...(r.language ? { stats: [{ label: "language", value: r.language }] } : {}),
				note: releasedCaption(at, now),
				href: r.url,
			},
		],
	});
	return { kind: "release", key: `release:${r.repo}@${r.tag}`, at: Math.min(at, now), widget };
}

/** A saved workout's moment, while it ended under its hold ago: its session
 *  card, without its title (where he trains stays his). Else null. */
export function workoutMoment(id: string, s: HevySession["session"], today: string, now: number): StoredMoment | null {
	const ago = s?.endedMinutesAgo;
	if (!s || ago === null || ago === undefined || ago * 60_000 >= MOMENTS.workout.holdMs) return null;
	const widget = liftingWidget({ view: "session", today, s: { ...s, title: null } });
	if (!widget || Array.isArray(widget)) return null;
	return { kind: "workout", key: `workout:${id}`, at: now - ago * 60_000, widget };
}
