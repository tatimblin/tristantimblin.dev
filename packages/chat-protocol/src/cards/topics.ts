// kind "topics" v1: what the uploaded Tristan knows, as a tree: the help
// answer, and the shrug's (with its 404 line). Built from the registry
// (each capability's `tree`), never written by a model. Not a boxed card:
// a few lines of terminal output. Each topic is a word, a brief of what it
// covers and the question that asks it; `known` counts the topics, the
// extras after them (the paint) aren't counted.
//
//   404 favorite-color not found. That part of me hasn't uploaded yet.
//
//   tristan/
//   ├── 🚲 rides    Bay Wheels trips, miles, best days
//   │   └── how far have you biked?
//   └── 🎨 theme    page colors and prompt: presets, or describe a look
//       └── switch to night
//
//   █████████░░░░░░ uploading · 9 things so far, plus the paint

import * as z from "zod/mini";
import { defineCard } from "./define";

const Line = z.string().check(z.minLength(1), z.maxLength(80));

export const TopicItem = z.object({
	/** "🚲". */
	emoji: z.string().check(z.minLength(1), z.maxLength(16)),
	/** One word: "rides". */
	name: z.string().check(z.regex(/^[a-z]{1,16}$/)),
	/** What it covers: "Bay Wheels trips, miles, best days". */
	brief: Line,
	/** The question its line asks when clicked. */
	ask: z.string().check(z.minLength(1), z.maxLength(200)),
});
export type TopicItem = z.infer<typeof TopicItem>;

/** A slug for what wasn't found: "favorite-color". One to three words,
 *  each starting with a letter, so it can't carry a number ("415-555-0199"). */
export const Slug = z.string().check(z.regex(/^[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*){0,2}$/), z.maxLength(32));

export const TopicsData = z.object({
	/** The shrug's 404 line; `slug` the thing it didn't find, when there's a sensible one. */
	missing: z.optional(z.object({ slug: z.optional(Slug) })),
	items: z.array(TopicItem).check(z.minLength(1), z.maxLength(16)),
	/** How many topics there are: the items, less the extras after them. */
	known: z.int().check(z.nonnegative()),
	/** What the extras add, after the count: "the paint". */
	plus: z.optional(Line),
});
export type TopicsData = z.infer<typeof TopicsData>;

/** "404 favorite-color not found. That part of me hasn't uploaded yet." */
export const MISSING_TAIL = "That part of me hasn't uploaded yet.";
export const missingLine = (m: NonNullable<TopicsData["missing"]>) => (m.slug ? `404 ${m.slug} not found. ${MISSING_TAIL}` : "404 · that part of me hasn't uploaded yet.");

/** "uploading · 9 things so far, plus the paint". */
export const progressLine = (d: Pick<TopicsData, "known" | "plus">) =>
	`uploading · ${d.known} thing${d.known === 1 ? "" : "s"} so far${d.plus ? `, plus ${d.plus}` : ""}`;

/** The decorative bar: a block for each topic known, then six to come. */
export const progressBar = (known: number) => "█".repeat(Math.min(known, 40)) + "░".repeat(6);

export const topics = defineCard({
	kind: "topics",
	v: 1,
	schema: TopicsData,
	// "404 favorite-color not found. That part of me hasn't uploaded yet. What I know so far: rides, Bay Wheels trips, miles, best days; … theme, page colors and prompt: presets, or describe a look. uploading · 9 things so far, plus the paint"
	text: (d) =>
		[
			...(d.missing ? [missingLine(d.missing)] : []),
			`What I know so far: ${d.items.map((i) => `${i.name}, ${i.brief}`).join("; ")}.`,
			progressLine(d),
		].join(" "),
});
