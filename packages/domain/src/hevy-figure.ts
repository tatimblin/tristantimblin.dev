// The muscle figure ("the guy"): public/hevy/base.webp with one transparent
// layer per muscle over it, and which of Hevy's muscle groups light which
// layers. Shared by the homepage widget (src/widgets/hevy) and /chat's
// body@1 card (src/chat/cards/body.ts), so the two light the same muscles.
// No zod here: both halves run in the browser, and ./hevy.ts (which
// re-exports these) carries the schemas.

/** The figure's layers, one image each over public/hevy/base.webp. */
export const LAYERS = [
	"biceps",
	"triceps",
	"shoulders",
	"chest",
	"traps",
	"lats",
	"abdominals",
	"obliques",
	"glutes",
	"quadriceps",
	"hamstrings",
	"calves",
] as const;
export type Layer = (typeof LAYERS)[number];

/** Hevy's muscle groups → the layers they light. Groups with no layer on the
 *  figure (forearms, lower back, full body, cardio…) are left out; so is
 *  their heat (FIGURE_GROUPS, the same keys). Abdominals light the obliques
 *  too, so there is no obliques group. */
export const GROUP_LAYERS: Record<string, readonly Layer[]> = {
	shoulders: ["shoulders"],
	chest: ["chest"],
	biceps: ["biceps"],
	triceps: ["triceps"],
	lats: ["lats"],
	upper_back: ["traps"],
	traps: ["traps"],
	abdominals: ["abdominals", "obliques"],
	quadriceps: ["quadriceps"],
	hamstrings: ["hamstrings"],
	glutes: ["glutes"],
	calves: ["calves"],
};

/** The Hevy groups the figure can show; the data Worker publishes heat for
 *  these only (data/src/hevy/rules.ts). */
export const FIGURE_GROUPS: string[] = Object.keys(GROUP_LAYERS);

/** Groups as a sentence says them. */
const GROUP_NAMES: Record<string, string> = {
	upper_back: "upper back",
	lower_back: "lower back",
	full_body: "full body",
	abdominals: "abs",
	quadriceps: "quads",
};
/** "quads", "upper back": a Hevy group as a sentence says it. */
export const groupName = (g: string) => GROUP_NAMES[g] ?? g.replace(/_/g, " ");
