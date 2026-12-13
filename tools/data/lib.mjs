/**
 * The sources whose src/data file now comes from the Data Worker (data/)
 * instead of a fetcher here, and the checks a pulled snapshot must pass
 * before it replaces the committed file. pull.mjs runs them in the nightly.
 */

const HOUR = 3600 * 1000;
/** A snapshot older than this means the Worker's daily run failed. */
export const MAX_AGE_MS = 26 * HOUR;

const BIKE_HEADER = "date,rides,distance,duration";

/** Checks one bike-stats.csv against the committed one; returns a reason to refuse, or null. */
export function checkBike(next, prev) {
	const rows = (text) => text.trim().split("\n");
	const n = rows(next);
	if (n[0] !== BIKE_HEADER) return `bad header: ${n[0]?.slice(0, 60)}`;
	if (n.length < 2) return "no rows";
	if (!n.slice(1).every((r) => /^\d{4}-\d{2}-\d{2},\d+,[\d.]+,\d+$/.test(r))) return "a malformed row";
	if (prev) {
		const p = rows(prev);
		if (n.length < p.length) return `fewer rows than committed (${n.length - 1} < ${p.length - 1})`;
		if (n.at(-1) < p.at(-1)) return "older than the committed file";
	}
	return null;
}

/** source → where it lands and how it's checked. */
export const PULLS = {
	bike: { file: "src/data/bike-stats.csv", check: checkBike },
};

/** Why a snapshot built at `builtAt` (ISO) is too old at `now`, or null. */
export function staleness(builtAt, now = Date.now()) {
	const t = Date.parse(builtAt ?? "");
	if (Number.isNaN(t)) return "no x-built-at header";
	const age = now - t;
	return age > MAX_AGE_MS ? `built ${Math.round(age / HOUR)}h ago (the Worker's run failed?)` : null;
}
