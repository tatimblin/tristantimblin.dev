// The template writer: a sentence or two in Tristan's voice for each tool
// result. Suggested questions use it, and a model's answer falls back to it
// whenever the model's own words fail the number check, run long or break.

import type { RidesResult } from "../tools/biking";
import type { NowPlaying } from "../tools/music";
import type { WidgetEvent } from "./events";
import { count, longDate, miles, monthLabel, shortDate } from "./format";

export type ToolResult =
	| { name: "rides"; result: RidesResult | null }
	| { name: "now_playing"; result: NowPlaying | null };

export function ridesText(r: RidesResult | null): string {
	if (!r) return "My ride log is empty right now, so I can't tell you about my riding.";
	const week = r.week.reduce((s, d) => s + d.miles, 0);
	const life = `I've ridden ${miles(r.miles)} miles on Bay Wheels bikes over ${count(r.rides)} rides.`;
	const recent = week > 0 ? `In the last week I rode ${miles(week)} miles.` : "I haven't ridden in the last week.";
	const m = r.month;
	if (!m) return `${life} ${recent}`;
	if (!m.known)
		return `My ride log only starts on ${longDate(r.since)}, so I can't see ${monthLabel(m.key)}. ${life}`;
	const when = m.from ? `From ${longDate(m.from)}, when my log starts, to the end of ${monthLabel(m.key)}` : `In ${monthLabel(m.key)}`;
	if (m.miles === 0) return `${when} I didn't ride at all.`;
	return `${when} I rode ${miles(m.miles)} miles over ${count(m.rides)} rides.`;
}

export function musicText(np: NowPlaying | null): string {
	if (!np) return "I can't hear my music right now: the Spotify feed didn't answer.";
	const by = np.artists ? ` by ${np.artists}` : "";
	return np.playing
		? `Right now I'm listening to ${np.track}${by}.`
		: `Nothing's playing right now. The last thing I played was ${np.track}${by}.`;
}

export const toolText = (t: ToolResult) => (t.name === "rides" ? ridesText(t.result) : musicText(t.result));

/** The bare widget for a result, or null when there's nothing to show. */
export function toolWidget(t: ToolResult): WidgetEvent | null {
	if (t.name === "rides") {
		const r = t.result;
		if (!r) return null;
		const m = r.month?.known ? r.month : undefined;
		return {
			type: "widget",
			widget: "biking",
			title: m ? `bay wheels · ${monthLabel(m.key)}` : "bay wheels · lifetime",
			value: `${miles(m ? m.miles : r.miles)} mi`,
			caption: m
				? `${count(m.rides)} rides${m.from ? ` since ${shortDate(m.from)}` : ""}`
				: `${count(r.rides)} rides · ${miles(r.mph)} mph average`,
			// The last 7 days only belong under the lifetime number.
			...(m ? {} : { items: r.week.map((d) => ({ label: shortDate(d.date), value: d.miles > 0 ? `${miles(d.miles)} mi` : "·" })) }),
		};
	}
	const np = t.result;
	if (!np) return null;
	return {
		type: "widget",
		widget: "music",
		title: np.playing ? "spotify · now playing" : "spotify · last played",
		value: np.track,
		caption: [np.artists, np.album].filter(Boolean).join(" · "),
		...(np.url ? { href: np.url } : {}),
	};
}
