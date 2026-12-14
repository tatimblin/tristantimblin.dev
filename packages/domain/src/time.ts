/** Days and months as the site counts them. A day is a "YYYY-MM-DD" string
 *  and a month a "YYYY-MM" key; the arithmetic runs in UTC so a DST change
 *  never moves a date. Only "today" depends on a zone: the sources' days are
 *  Pacific. */

export const TIME_ZONE = "America/Los_Angeles";

const DAY_MS = 864e5;

/** The Pacific date of `now`, "YYYY-MM-DD". */
export const localDate = (now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: TIME_ZONE });

/** The date `n` days after `date` (before it, for a negative `n`). */
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The Monday of a date's week. */
export const mondayOf = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));

/** The last day of a month: "2026-02" → "2026-02-28". */
export const monthEnd = (key: string) => {
	const [y, m] = key.split("-").map(Number) as [number, number];
	return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** The month before: "2026-01" → "2025-12". */
export const prevMonth = (key: string) => {
	const [y, m] = key.split("-").map(Number) as [number, number];
	return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};
