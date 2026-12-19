// Moments: cards /chat posts without being asked, when something just
// happened. Each kind has a rank (a higher one is posted over a lower one
// showing; a lower one waits) and a lifetime: a point in time (a workout
// ending) stays relevant for holdMs after it; one with no holdMs (music) only
// while its source says it's on. A `single` kind keeps only its newest one
// alive: a new one replaces it (a newer release). Adding a kind is a line
// here and something that produces it.

export const MOMENTS = {
	workout: { rank: 3, holdMs: 30 * 60_000 },
	release: { rank: 2, holdMs: 12 * 60 * 60_000, single: true },
	track: { rank: 1 },
} as const satisfies Record<string, { rank: number; holdMs?: number; single?: boolean }>;

export type MomentKind = keyof typeof MOMENTS;

/** A moment's rank; an unknown kind (a newer Worker) ranks below them all. */
export const rankOf = (kind: string): number => (MOMENTS as Record<string, { rank: number }>)[kind]?.rank ?? 0;

/** Whether a kind keeps only its newest moment alive. */
export const isSingle = (kind: string): boolean => !!(MOMENTS as Record<string, { single?: boolean }>)[kind]?.single;

/** "just now", "5 minutes ago", "2 hours ago", "3 days ago": how long ago, from milliseconds. */
export function agoText(ms: number): string {
	const minutes = Math.floor(Math.max(0, ms) / 60_000);
	const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
	if (minutes < 1) return "just now";
	if (minutes < 60) return say(minutes, "minute");
	if (minutes < 48 * 60) return say(Math.floor(minutes / 60), "hour");
	return say(Math.floor(minutes / 1440), "day");
}
