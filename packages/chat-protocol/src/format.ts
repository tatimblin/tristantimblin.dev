// Number and date formatting shared by the writer and the widgets.

import { prevMonth } from "@whois/domain/time";

const MONTHS = [
	"January", "February", "March", "April", "May", "June",
	"July", "August", "September", "October", "November", "December",
];

/** 1727.594 → "1,727.6" (one decimal, thousands separated). */
export const miles = (n: number) =>
	n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** ["a", "b", "c"] → "a, b and c"; `last` joins the final two (", or "). */
export const listOf = (xs: string[], last = " and ") => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")}${last}${xs.at(-1)}`);

/** 1133 → "1,133". */
export const count = (n: number) => Math.round(n).toLocaleString("en-US");

/** "2026-11" → "November 2026". */
export const monthLabel = (key: string) => {
	const [y, m] = key.split("-").map(Number);
	return `${MONTHS[(m ?? 1) - 1]} ${y}`;
};

/** "2025-11-22" → "November 22, 2025". */
export const longDate = (date: string) => {
	const [y, m, d] = date.split("-").map(Number);
	return `${MONTHS[(m ?? 1) - 1]} ${d}, ${y}`;
};

/** "2026-09-26" → "Sep 2026": a post's month, as the writing card dates it. */
export const monthYear = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]!.slice(0, 3)} ${date.slice(0, 4)}`;

/** "2026-02-02" → "Feb 2, 2026". */
export const mediumDate = (date: string) => longDate(date).replace(/^([A-Z][a-z]{2})[a-z]*/, "$1");

/** "2026-12-09" → "Dec 9". */
export const shortDate = (date: string) => {
	const [, m, d] = date.split("-").map(Number);
	return `${MONTHS[(m ?? 1) - 1]!.slice(0, 3)} ${d}`;
};

/** "2026-12-07", "2026-12-08" → "Dec 7–8"; "2026-11-30", "2026-12-01" → "Nov 30–Dec 1". */
export const dayRange = (from: string, to: string) =>
	from.slice(0, 7) === to.slice(0, 7) ? `${shortDate(from)}–${Number(to.slice(8))}` : `${shortDate(from)}–${shortDate(to)}`;

/** Every month from `earliest` ("2024-11") through today's, newest first:
 *  the same list all month, a new one on the 1st. */
export function monthsSince(today: string, earliest: string): string[] {
	const out: string[] = [];
	for (let k = today.slice(0, 7); k >= earliest; k = prevMonth(k)) out.push(k);
	return out;
}

/** The months a month question can name: the last `n`, newest first. */
export function recentMonths(today: string, n = 18): string[] {
	let [y, m] = today.split("-").map(Number) as [number, number];
	const out: string[] = [];
	for (let i = 0; i < n; i++) {
		out.push(`${y}-${String(m).padStart(2, "0")}`);
		if (--m === 0) [y, m] = [y - 1, 12];
	}
	return out;
}
