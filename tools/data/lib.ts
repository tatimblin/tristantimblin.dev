/**
 * The src/data files the Data Worker (data/) collects: how each source's
 * snapshot becomes its files and the checks they must pass before they
 * replace the committed ones. pull.ts runs them in the nightly.
 */
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { addDays, localDate, TIME_ZONE } from "@whois/domain/time";

/** A file's check: why `next` may not replace `prev` (null when there is no
 *  committed file), or null when it may. */
export type Check = (next: string, prev: string | null) => string | null;

/** One file a source lands in. */
export interface PullFile {
	file: string;
	check: Check;
}

/** One source of PULLS: the files its one snapshot lands in. */
export interface Pull {
	files: PullFile[];
	transform?: (text: string) => Promise<string | string[]>;
	maxAgeMs?: (now: number) => number;
}

const HOUR = 3600 * 1000;
/** A daily source's snapshot older than this means the Worker's run failed. */
export const MAX_AGE_MS = 26 * HOUR;

const BIKE_HEADER = "date,rides,distance,duration";

/** Checks one bike-stats.csv against the committed one; returns a reason to refuse, or null. */
export function checkBike(next: string, prev: string | null): string | null {
	const rows = (text: string) => text.trim().split("\n");
	const n = rows(next);
	if (n[0] !== BIKE_HEADER) return `bad header: ${n[0]?.slice(0, 60)}`;
	if (n.length < 2) return "no rows";
	if (!n.slice(1).every((r) => /^\d{4}-\d{2}-\d{2},\d+,[\d.]+,\d+$/.test(r))) return "a malformed row";
	if (prev) {
		const p = rows(prev);
		if (n.length < p.length) return `fewer rows than committed (${n.length - 1} < ${p.length - 1})`;
		if (n[n.length - 1] < p[p.length - 1]) return "older than the committed file";
	}
	return null;
}

/**
 * Checks a JSON snapshot against the committed file: it parses, has the same
 * top-level keys, and none of `lists` (top-level arrays) got shorter: a
 * snapshot that lost history is refused.
 */
export function checkJson(lists: string[] = []): Check {
	return (next, prev) => {
		let n: Record<string, unknown>;
		try {
			n = JSON.parse(next);
		} catch {
			return "not JSON";
		}
		if (!n || typeof n !== "object" || Array.isArray(n)) return "not an object";
		if (!prev) return null;
		const p: Record<string, unknown> = JSON.parse(prev);
		const keys = (o: object) => Object.keys(o).sort().join(",");
		if (keys(n) !== keys(p)) return `top-level keys changed: ${keys(n)} (was ${keys(p)})`;
		for (const k of lists) {
			const list = n[k];
			if (!Array.isArray(list)) return `${k} is not a list`;
			const was = (p[k] as { length?: number } | null | undefined)?.length ?? 0;
			if (list.length < was) return `${k} shrank (${list.length} < ${was})`;
		}
		return null;
	};
}

/** Every string in a JSON value, keys included. */
const strings = (v: unknown): string[] =>
	typeof v === "string"
		? [v]
		: Array.isArray(v)
			? v.flatMap(strings)
			: v && typeof v === "object"
				? Object.entries(v).flatMap(([k, x]) => [k, ...strings(x)])
				: [];

const UPSTREAM_KEYS = "date,repo,number,url";
const REPO_KEYS = "name,url,lang";

/** github.json, as far as checkGithub reads it. */
interface GithubFile {
	username: unknown;
	stars: number;
	days: [string, number, number | null][];
	upstream?: { repo: string; number: number; url: string }[];
	repos?: { name: string; url: string }[];
	dayLanguages?: Record<string, Record<string, number>>;
	languageColors?: Record<string, string>;
}

/**
 * Checks one github.json: checkJson's shape and history, then the privacy
 * rules. The nightly commits and deploys what passes, so a repository that
 * slipped through the Worker's query is refused here, before it ships.
 */
export function checkGithub(next: string, prev: string | null): string | null {
	const shape = checkJson(["days"])(next, prev);
	if (shape) return shape;
	const f: GithubFile = JSON.parse(next);
	const login = String(f.username).toLowerCase();
	if (!Number.isInteger(f.stars) || f.stars < 0) return "stars is not one whole number";
	for (const u of f.upstream ?? []) {
		if (Object.keys(u).join() !== UPSTREAM_KEYS) return "an upstream PR with other fields";
		if (u.repo.split("/")[0].toLowerCase() === login) return `upstream lists the viewer's own repository (${u.repo})`;
		if (u.url !== `https://github.com/${u.repo}/pull/${u.number}`) return `an upstream URL that is not its PR's (${u.url})`;
	}
	for (const r of f.repos ?? []) {
		if (Object.keys(r).join() !== REPO_KEYS) return "a project with other fields";
		if (r.url !== `https://github.com/${r.name}`) return `a project URL that is not its repository's (${r.url})`;
	}
	if (!f.days.every(([, , i]) => i === null || f.repos?.[i])) return "a day's project index out of range";
	for (const [day, langs] of Object.entries(f.dayLanguages ?? {})) {
		if (!/^\d{4}-\d\d-\d\d$/.test(day)) return `a language day that is not a date (${day.slice(0, 60)})`;
		if (!Object.keys(langs).every((k) => Object.hasOwn(f.languageColors ?? {}, k))) return `a language without a colour on ${day}`;
	}
	// Outside the projects and upstream, no repository path (owner/name) and
	// no github.com URL.
	const allowed = new Set([...(f.upstream ?? []).flatMap((u) => [u.repo, u.url]), ...(f.repos ?? []).flatMap((r) => [r.name, r.url])]);
	const leak = strings({ ...f, upstream: undefined }).find((s) => !allowed.has(s) && (/^[\w.-]+\/[\w.-]+$/.test(s) || /github\.com\//.test(s)));
	if (leak) return `a repository outside the projects and upstream (${leak.slice(0, 60)})`;
	return null;
}

/** The committed files' text: tab-indented JSON and a final newline. */
export const pretty = (value: unknown): string => `${JSON.stringify(value, null, "\t")}\n`;

/** Hevy's file keeps one line per week and per day, so a nightly diff reads
 *  day by day. */
export function hevyText(summary: { weeks: unknown[]; days: unknown[] }): string {
	const rows = (xs: unknown[]) => `[\n${xs.map((x) => `\t\t${JSON.stringify(x)}`).join(",\n")}\n\t]`;
	const json = JSON.stringify({ ...summary, weeks: "@weeks", days: "@days" }, null, "\t")
		.replace('"@weeks"', rows(summary.weeks))
		.replace('"@days"', rows(summary.days));
	return `${json}\n`;
}

const VOLO_KEYS = "updated,username,seasons";

/** volo.json, as far as checkVolo reads it. */
interface VoloFile {
	seasons: { id: string; games: { result: unknown }[] }[];
}

/** Checks one volo.json against the committed one; returns a reason to refuse, or null. */
export function checkVolo(next: string, prev: string | null): string | null {
	let n: VoloFile | null;
	try {
		n = JSON.parse(next);
	} catch {
		return "not JSON";
	}
	if (!n || Object.keys(n).join() !== VOLO_KEYS) return `not volo.json's shape (keys: ${Object.keys(n ?? {}).join(",").slice(0, 60)})`;
	if (!Array.isArray(n.seasons) || !n.seasons.every((s) => s && typeof s.id === "string" && Array.isArray(s.games))) return "malformed seasons";
	// An empty score is not a result: count only games that have one.
	const results = (f: VoloFile) => f.seasons.reduce((k, s) => k + s.games.filter((g) => g.result).length, 0);
	if (!results(n)) return "not one recorded result";
	if (prev) {
		const p: VoloFile = JSON.parse(prev);
		const ids = new Set(n.seasons.map((s) => s.id));
		const lost = p.seasons.filter((s) => !ids.has(s.id)).length;
		if (lost) return `${lost} committed season(s) missing`;
		// Total games can fall (a fixture cancelled); recorded results can't.
		if (results(n) < results(p)) return `fewer recorded results than committed (${results(n)} < ${results(p)})`;
	}
	return null;
}

const AMC_KEYS = "updated,movies";

/** amc.json, as far as checkAmc reads it. */
interface AmcFile {
	movies: { name: unknown; iso: string; date: unknown; day: unknown; upcoming?: boolean }[];
}

/** Checks one amc.json against the committed one; returns a reason to refuse,
 *  or null. Seen showings never go down (a booking can be cancelled, so the
 *  upcoming ones may). */
export function checkAmc(next: string, prev: string | null): string | null {
	let n: AmcFile | null;
	try {
		n = JSON.parse(next);
	} catch {
		return "not JSON";
	}
	if (!n || Object.keys(n).join() !== AMC_KEYS) return `not amc.json's shape (keys: ${Object.keys(n ?? {}).join(",").slice(0, 60)})`;
	if (!Array.isArray(n.movies) || !n.movies.length) return "no movies";
	const ok = (m: AmcFile["movies"][number]) => m && typeof m.name === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.iso) && typeof m.date === "string" && typeof m.day === "string";
	if (!n.movies.every(ok)) return "a malformed movie";
	if (prev) {
		const seen = (f: AmcFile) => f.movies.filter((m) => !m.upcoming).length;
		const p: AmcFile = JSON.parse(prev);
		if (seen(n) < seen(p)) return `fewer seen movies than committed (${seen(n)} < ${seen(p)})`;
	}
	return null;
}

/** Checks one amc-films.json against the committed one: films are never
 *  deleted, so every committed key is still there. */
export function checkAmcFilms(next: string, prev: string | null): string | null {
	let n: Record<string, unknown> | null;
	try {
		n = JSON.parse(next);
	} catch {
		return "not JSON";
	}
	if (!n || typeof n !== "object" || Array.isArray(n)) return "not an object";
	const keys = Object.keys(n);
	if (!keys.every((k) => /^[a-z0-9-]+$/.test(k) && n[k] && typeof n[k] === "object" && !Array.isArray(n[k]))) return "a malformed film";
	if (prev) {
		const lost = Object.keys(JSON.parse(prev)).filter((k) => !(k in n));
		if (lost.length) return `${lost.length} committed film(s) missing (${lost.slice(0, 3).join(", ")})`;
	}
	return null;
}

/** amc's snapshot, { amc, films }, as its two files' texts: amc.json and
 *  amc-films.json. */
export const amcFiles = (snapshot: { amc: unknown; films: unknown }): string[] => [pretty(snapshot.amc), pretty(snapshot.films)];

// The Worker's Volo run (data/src/volo/index.ts): Wednesdays and Thursdays
// at 05:40 Pacific, so 13:40 UTC in winter and 12:40 UTC in summer.
const VOLO_DAYS = [3, 4];
const PACIFIC_CLOCK = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The latest Wednesday or Thursday 05:40 Pacific at or before `now`: the
 *  last time the Worker's Volo run was due. */
export function lastVoloRun(now: number): number {
	const today = localDate(new Date(now));
	for (let back = 0; back < 8; back++) {
		const date = addDays(today, -back);
		if (!VOLO_DAYS.includes(new Date(`${date}T00:00:00Z`).getUTCDay())) continue;
		const run = [12, 13].map((h) => Date.parse(`${date}T${h}:40:00Z`)).find((t) => PACIFIC_CLOCK.format(t) === "05:40")!;
		if (run <= now) return run;
	}
	throw new Error("unreachable");
}

/** A post or demo slug for every .md/.mdx file in src/content/<dir>. */
async function slugs(dir: string): Promise<string[]> {
	const files = await readdir(fileURLToPath(new URL(`../../src/content/${dir}`, import.meta.url)), { withFileTypes: true });
	return files.filter((f) => f.isFile() && /\.(md|mdx)$/.test(f.name)).map((f) => f.name.replace(/\.(md|mdx)$/, ""));
}

/** pageviews' snapshot → its file: the Worker keeps every path; the site
 *  publishes only real posts and demos (@whois/domain/pageviews forSite).
 *  `content` defaults to src/content's slugs; tests pass their own. */
export async function pageviewsText(text: string, content?: { posts: string[]; demos: string[] }): Promise<string> {
	const { forSite } = await import("@whois/domain/pageviews");
	const { posts, demos } = content ?? { posts: await slugs("txt"), demos: await slugs("demos") };
	return pretty(forSite(JSON.parse(text), { posts, demos }));
}

/**
 * source → where it lands, how it's checked, an optional `transform` from
 * the Worker's snapshot text to the file's text (async; absent, the text is
 * written as it came), and how old its snapshot may be at `now` (default
 * MAX_AGE_MS). A source with several files (amc) has a transform that gives
 * one text per file, in order, and every file must pass its check before any
 * is written. Volo runs Wednesdays and Thursdays only, so on the other days
 * its snapshot is days old and fine; it must be from the latest due run (an
 * hour's slack), so a failed run still shows.
 */
export const PULLS: Record<string, Pull> = {
	bike: { files: [{ file: "src/data/bike-stats.csv", check: checkBike }] },
	github: { files: [{ file: "src/2026/data/github.json", check: checkGithub }], transform: async (text) => pretty(JSON.parse(text)) },
	// Always 8 weeks; `days` is not grow-only (it runs from the first week's
	// Monday, so it drops by six every Monday).
	hevy: { files: [{ file: "src/2026/data/hevy.json", check: checkJson(["weeks"]) }], transform: async (text) => hevyText(JSON.parse(text)) },
	pageviews: { files: [{ file: "src/data/pageviews.json", check: checkJson(["days"]) }], transform: (text) => pageviewsText(text) },
	volo: {
		files: [{ file: "src/2026/data/volo.json", check: checkVolo }],
		transform: async (text) => pretty(JSON.parse(text)),
		maxAgeMs: (now) => now - lastVoloRun(now) + HOUR,
	},
	amc: {
		files: [
			{ file: "src/2026/data/amc.json", check: checkAmc },
			{ file: "src/2026/data/amc-films.json", check: checkAmcFilms },
		],
		transform: async (text) => amcFiles(JSON.parse(text)),
	},
};

/** Why a snapshot built at `builtAt` (ISO) is too old at `now`, or null. */
export function staleness(builtAt: string | null | undefined, now = Date.now(), maxAgeMs = MAX_AGE_MS): string | null {
	const t = Date.parse(builtAt ?? "");
	if (Number.isNaN(t)) return "no x-built-at header";
	const age = now - t;
	return age > maxAgeMs ? `built ${Math.round(age / HOUR)}h ago (the Worker's run failed?)` : null;
}
