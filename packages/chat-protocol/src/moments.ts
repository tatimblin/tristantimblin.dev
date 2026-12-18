// Moments: cards /chat posts without being asked, when something just
// happened. Each kind has a rank (a higher one is posted over a lower one
// showing; a lower one waits) and a lifetime: a point in time (a workout
// ending) stays relevant for holdMs after it; one with no holdMs (music) only
// while its source says it's on. Adding a kind is a line here and something
// that produces it.

export const MOMENTS = {
	workout: { rank: 2, holdMs: 30 * 60_000 },
	track: { rank: 1 },
} as const satisfies Record<string, { rank: number; holdMs?: number }>;

export type MomentKind = keyof typeof MOMENTS;

/** A moment's rank; an unknown kind (a newer Worker) ranks below them all. */
export const rankOf = (kind: string): number => (MOMENTS as Record<string, { rank: number }>)[kind]?.rank ?? 0;
