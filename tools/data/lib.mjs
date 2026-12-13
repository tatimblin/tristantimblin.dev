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

/**
 * Checks a JSON snapshot against the committed file: it parses, has the same
 * top-level keys, and none of `lists` (top-level arrays) got shorter: a
 * snapshot that lost history is refused.
 */
export function checkJson(lists = []) {
	return (next, prev) => {
		let n;
		try {
			n = JSON.parse(next);
		} catch {
			return "not JSON";
		}
		if (!n || typeof n !== "object" || Array.isArray(n)) return "not an object";
		if (!prev) return null;
		const p = JSON.parse(prev);
		const keys = (o) => Object.keys(o).sort().join(",");
		if (keys(n) !== keys(p)) return `top-level keys changed: ${keys(n)} (was ${keys(p)})`;
		for (const k of lists) {
			if (!Array.isArray(n[k])) return `${k} is not a list`;
			if (n[k].length < (p[k]?.length ?? 0)) return `${k} shrank (${n[k].length} < ${p[k].length})`;
		}
		return null;
	};
}

/** The file text the fetchers wrote: tab-indented JSON and a final newline. */
export const pretty = (value) => `${JSON.stringify(value, null, "\t")}\n`;

/** Hevy's file keeps one line per week and per day (tools/hevy/fetch.mjs),
 *  so a nightly diff reads day by day. */
export function hevyText(summary) {
	const rows = (xs) => `[\n${xs.map((x) => `\t\t${JSON.stringify(x)}`).join(",\n")}\n\t]`;
	const json = JSON.stringify({ ...summary, weeks: "@weeks", days: "@days" }, null, "\t")
		.replace('"@weeks"', rows(summary.weeks))
		.replace('"@days"', rows(summary.days));
	return `${json}\n`;
}

/**
 * source → where it lands, how it's checked, and an optional `transform`
 * from the Worker's snapshot text to the file's text (run in the repo, so it
 * may read src/content).
 */
export const PULLS = {
	bike: { file: "src/data/bike-stats.csv", check: checkBike },
	github: { file: "src/data/github.json", check: checkJson(["days"]), transform: "pretty" },
	hevy: { file: "src/data/hevy.json", check: checkJson(), transform: "hevy" },
	// The Worker keeps every path; the site publishes only real posts and
	// demos (data/src/pageviews/site.ts forSite).
	pageviews: { file: "src/data/pageviews.json", check: checkJson(["days"]), transform: "pageviews" },
};

/** Why a snapshot built at `builtAt` (ISO) is too old at `now`, or null. */
export function staleness(builtAt, now = Date.now()) {
	const t = Date.parse(builtAt ?? "");
	if (Number.isNaN(t)) return "no x-built-at header";
	const age = now - t;
	return age > MAX_AGE_MS ? `built ${Math.round(age / HOUR)}h ago (the Worker's run failed?)` : null;
}
