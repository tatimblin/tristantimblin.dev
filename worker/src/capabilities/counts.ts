// A count over a period, as the lifting tool's count view and the code tool
// answer one: days at the gym this week, GitHub contributions in the last
// 30 days. Not a capability: what those two say alike, drawn as one generic
// card, tally@1 (@whois/chat-protocol/cards/tally.ts). The model picks only
// closed enums; the tool works out the period and says what the source
// really covered.
//
// An adapter reads its data and returns a `Counted`: the card's data, the
// lead of the template sentence, the facts a reply may state, and a note for
// the model.

import { addDays, mondayOf } from "@whois/domain/time";
import { count, shortDate } from "@whois/chat-protocol/format";
import { tally } from "@whois/chat-protocol/cards";
import { deltaWords, type TallyData } from "@whois/chat-protocol/cards/tally";
import type { None } from "../core/capability";

/** Every period a count may name; each tool takes its own few. */
export type Period = "this_week" | "last_week" | "last_7_days" | "last_30_days" | "this_month" | "last_month";

/** What an adapter returns: the card (bar its title, which the period
 *  names), the template's opening words, its facts and a note. Or no card,
 *  with the sentence that says why. */
export type Counted =
	| {
			card: Omit<TallyData, "title" | "name">;
			/** "This week, through Dec 11," */
			lead: string;
			/** A sentence after the count: the plan, the comparison. */
			more?: string;
			facts: (string | number)[];
			note?: string;
	  }
	| None;

/** How a measure is said: the verb (past and perfect) and the noun. */
export type Say = { past: string; perfect: string; one: string; other: string };

export const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

/** The Monday of the calendar week a period names. */
export const mondayFor = (period: Period, today: string) => addDays(mondayOf(today), period === "last_week" ? -7 : 0);

/** A calendar week's card label and lead: "This week, through Dec 11," while
 *  it runs, else "Last week (Nov 30 – Dec 6),". */
export function weekWords(period: Period, from: string, to: string, through: string, partial: boolean) {
	const week = period === "this_week" ? "This week" : "Last week";
	return { label: week.toLowerCase(), lead: partial ? `${week}, through ${shortDate(through)},` : `${week} (${shortDate(from)} – ${shortDate(to)}),` };
}

/** The sentence after a count compared with the period before. */
export const compared = (c: { label: string; delta: number }) => (c.delta ? `That's ${deltaWords(c.delta, count)} than ${c.label}.` : `That's the same as ${c.label}.`);

/** The note's line for a week or month that isn't over. */
export const soFar = (unit: "week" | "month") => `The ${unit} isn't over: say "so far".`;

type Some = Exclude<Counted, None>;

/** The template sentence: the lead, the count, then the rest. */
export function countText(r: Some, say: Say): string {
	const partial = r.card.window.partial;
	const head = `${r.lead} I${partial ? "'ve" : ""} ${partial ? say.perfect : say.past} ${r.card.display} ${plural(r.card.value, say.one, say.other)}.`;
	return [head, ...(r.more ? [r.more] : []), ...(r.card.exact === false ? ["That figure isn't exact: my log has gaps around it."] : [])].join(" ");
}

/** What the model reads of a count. */
export const countModel = (r: Counted) => ("none" in r ? { card: null, note: r.note } : { card: r.card, ...(r.note ? { note: r.note } : {}) });

/** What a reply after a count may state. */
export function countFacts(r: Some): (string | number)[] {
	const c = r.card;
	return [
		...r.facts,
		c.value,
		c.display,
		c.window.from,
		c.window.to,
		c.window.through,
		...(c.target ? [c.target.value, c.target.display] : []),
		...(c.compare ? [c.compare.value, c.compare.display, Math.abs(c.compare.delta)] : []),
		...(c.items ?? []).map((i) => i.value),
	];
}

/** The tally card: "gym · this week". */
export const countWidget = (r: Some, name: string, title: string) => tally.make({ name, title: `${title} · ${r.card.window.label}`, ...r.card });
