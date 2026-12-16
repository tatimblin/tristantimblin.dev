// When each source runs: one cron every TICK minutes, and each tick runs
// the source whose run (src/source.ts Run) is due on Pacific clock time.
// Its own module because the Worker's entry (index.ts) may export only
// handlers.

import { TIME_ZONE } from "@whois/domain/time";
import type { Run } from "./source";
import { SOURCES } from "./sources";

/** The one cron's period, in minutes: wrangler.jsonc fires it every TICK. */
export const TICK = 5;

const CLOCK = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Pacific weekday (0 Sunday) and minute of the day at `ms`. */
export function clock(ms: number) {
	const p = Object.fromEntries(CLOCK.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
	return { day: WEEKDAYS.indexOf(p.weekday!), minute: Number(p.hour) * 60 + Number(p.minute) };
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The minutes of the day a run fires on. */
export function slots(r: Run): number[] {
	const from = minutesOf(r.at);
	const to = r.until ? minutesOf(r.until) : from;
	const out: number[] = [];
	for (let m = from; m <= to; m += r.every ?? 1440) out.push(m);
	return out;
}

/** What's due at `ms`: each source's run that fires on this Pacific weekday and minute. */
export function due(ms: number, sources = SOURCES) {
	const { day, minute } = clock(ms);
	return sources.flatMap((source) =>
		source.runs.filter((r) => (!r.days || r.days.includes(day)) && slots(r).includes(minute)).map((run) => ({ source, run })),
	);
}

