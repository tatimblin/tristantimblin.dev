// kind "body" v1, lifting only: the homepage's muscle figure ("the guy"),
// lit by Hevy muscle group at one of three levels (1 worked, 0.55 a little,
// 0.25 faint). One card for a session, what he's worked lately, or an exercise
// (its primary muscles lit, its secondaries half): beside the figure an
// optional headline (an exercise's estimated max), a few stats and a
// legend; under it an optional line (the max by week, its ends labelled)
// and the caption. `live` marks a session that ended within the hour.
//
//   ╭┄ gym · bench press ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆  o   o     just finished · 35 min ago  ┆
//   ┆ /█\ /█\    225 lb                      ┆
//   ┆  ^   ^     185 × 6 best set            ┆
//   ┆ ___.--'‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾• ┆
//   ┆ Sep 22 · 195               Dec 13 · 225 ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import * as z from "zod/mini";
import { groupName } from "@whois/domain/hevy-figure";
import { listOf, shortDate } from "../format";
import { defineCard } from "./define";
import { Headline, Point, Stat } from "./series";

const Line = z.string().check(z.minLength(1));

/** A group's level: worked, a little, faint. */
export const LEVELS = [1, 0.55, 0.25] as const;
export type Level = (typeof LEVELS)[number];

export const BodyData = z.object({
	name: z.literal("hevy"),
	/** "gym · bench press". */
	title: Line,
	/** Hevy muscle groups ("quadriceps", "upper_back") and how lit. A group
	 *  the figure has no layer for (forearms) is named, not drawn. */
	groups: z.array(z.object({ group: z.string().check(z.regex(/^[a-z][a-z_]*$/)), level: z.union([z.literal(1), z.literal(0.55), z.literal(0.25)]) })).check(z.maxLength(20)),
	/** "worked" "quads, hamstrings"; `hot` in the accent. */
	legend: z.optional(z.array(z.object({ label: Line, value: Line, hot: z.optional(z.boolean()) })).check(z.maxLength(4))),
	/** "225" "lb". */
	headline: z.optional(Headline),
	stats: z.optional(z.array(Stat).check(z.maxLength(3))),
	/** One series under the figure, oldest first, its ends' values as said. */
	line: z.optional(z.object({ points: z.array(Point).check(z.minLength(1), z.maxLength(60)), from: Line, to: Line })),
	/** The session ended this long ago, within the hour. */
	live: z.optional(z.object({ endedMinutesAgo: z.number().check(z.int(), z.nonnegative(), z.maximum(59)) })),
	caption: z.optional(Line),
});
export type BodyData = z.infer<typeof BodyData>;

/** "just finished · 35 min ago". */
export const liveLine = (minutes: number) => `just finished · ${minutes < 1 ? "now" : `${minutes} min ago`}`;

/** The groups at each level as words: "worked: chest; a little: triceps and shoulders". */
export function figureWords(groups: BodyData["groups"]): string {
	const at = (l: Level) => groups.filter((g) => g.level === l).map((g) => groupName(g.group));
	const parts = (
		[
			[1, "worked"],
			[0.55, "a little"],
			[0.25, "faint"],
		] as const
	)
		.map(([l, label]) => [label, at(l)] as const)
		.filter(([, gs]) => gs.length)
		.map(([label, gs]) => `${label}: ${listOf(gs)}`);
	return parts.length ? parts.join("; ") : "nothing worked";
}

/** The figure's accessible name: "Muscle figure, worked: chest; a little: triceps and shoulders". */
export const figureLabel = (d: Pick<BodyData, "groups">) => `Muscle figure, ${figureWords(d.groups)}`;

/** The line's two ends as the card labels them: "Sep 22 · 195", "Dec 13 · 225". */
export const lineEnds = (l: NonNullable<BodyData["line"]>): [string, string] => [
	`${shortDate(l.points[0]!.x)} · ${l.from}`,
	`${shortDate(l.points.at(-1)!.x)} · ${l.to}`,
];

export const body = defineCard({
	kind: "body",
	v: 1,
	schema: BodyData,
	// "gym · bench press: 225 lb. best set: 185 × 6. worked: chest; a little: triceps and shoulders. Sep 22 · 195 to Dec 13 · 225"
	text: (d) =>
		[
			d.headline ? `${d.title}: ${d.headline.unit ? `${d.headline.display} ${d.headline.unit}` : d.headline.display}` : d.title,
			...(d.live ? [liveLine(d.live.endedMinutesAgo)] : []),
			...(d.stats?.length ? [d.stats.map((s) => `${s.label}: ${s.display}`).join(", ")] : []),
			d.legend?.length ? d.legend.map((l) => `${l.label}: ${l.value}`).join("; ") : figureWords(d.groups),
			...(d.line ? [lineEnds(d.line).join(" to ")] : []),
			...(d.caption ? [d.caption] : []),
		].join(". "),
});
