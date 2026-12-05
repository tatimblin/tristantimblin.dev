// GitHub stats: read at build time (frontmatter runs in Node) from
// github.json, which the nightly workflow regenerates
// (tools/github-stats/fetch.mjs writes to this file's path, and its lib.mjs
// decides what may be published), and shaped for Github.astro by
// cardModel(): the year of days as a hex spiral round today, each day in its
// leading language's colour (./palette.ts), the upstream PR days as links,
// the streak, and the little the script needs to name a hovered day.
//
// Vite inlines the JSON at build time, so the data is bundled with the page:
// no filesystem read or API call at render time, and no token shipped to the
// client.
import data from "../../data/github.json";
import { activityStep, classify, contrast, otherRamp, resolveRamps, THEME, THEMES, type DayLangs } from "./palette";
import { centre, type ClientData, CX, CY, DESIGN_W, drawn, hexPath, R, R_DRAWN, R_TODAY, type Replay, spiral } from "./shared";
import { PR_OPEN } from "./octicons";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 2", or "Dec 22, 2025" outside `today`'s year: for a link's
 *  accessible name only (the card shows no dates). */
export function shortDate(iso: string, today: string): string {
	const [y, m, d] = iso.split("-").map(Number);
	return `${MONTHS[m! - 1]} ${d}${String(y) !== today.slice(0, 4) ? `, ${y}` : ""}`;
}

export interface ContribDay {
	date: string;
	count: number;
}

export interface Upstream {
	date: string;
	repo: string;
	number: number;
	title: string;
	url: string;
}

export interface GithubStats {
	username: string;
	profileUrl: string;
	totalContributions: number;
	/** Every day of the calendar, oldest first; the last is the newest. */
	days: ContribDay[];
	/** date → {language: commits}. */
	dayLanguages: Record<string, DayLangs>;
	/** language → linguist colour. */
	languageColors: Record<string, string>;
	upstream: Upstream[];
}

const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v);

// Defensive normalization: github.json is generated, but a missing or partial
// field renders an emptier card rather than failing the build.
export function getGithubStats(raw: unknown = data): GithubStats {
	const r = (raw ?? {}) as Record<string, unknown>;
	const username = str(r.username, "tatimblin");
	const weeks = Array.isArray(r.weeks) ? (r.weeks as Array<{ days?: unknown }>) : [];
	const days = weeks
		.flatMap((w) => (Array.isArray(w?.days) ? (w.days as Array<Record<string, unknown>>) : []))
		.filter((d) => isDate(d.date))
		.map((d) => ({ date: d.date as string, count: Math.max(0, Number(d.count) || 0) }));

	const dayLanguages: Record<string, DayLangs> = {};
	for (const [date, langs] of Object.entries((r.dayLanguages ?? {}) as Record<string, unknown>)) {
		if (!isDate(date) || !langs || typeof langs !== "object") continue;
		const day: Record<string, number> = {};
		for (const [k, v] of Object.entries(langs)) if (Number(v) > 0) day[k] = Number(v);
		dayLanguages[date] = day;
	}
	const languageColors: Record<string, string> = {};
	for (const [k, v] of Object.entries((r.languageColors ?? {}) as Record<string, unknown>))
		if (typeof v === "string" && /^#[0-9a-f]{3,6}$/i.test(v)) languageColors[k] = v;

	const upstream = (Array.isArray(r.upstream) ? (r.upstream as Array<Record<string, unknown>>) : [])
		.filter((u) => isDate(u.date) && typeof u.url === "string" && u.url.startsWith("https://github.com/"))
		.map((u) => ({
			date: u.date as string,
			repo: str(u.repo),
			number: Number(u.number) || 0,
			title: str(u.title),
			url: u.url as string,
		}));

	return {
		username,
		profileUrl: `https://github.com/${username}`,
		totalContributions: Number(r.totalContributions) || 0,
		days,
		dayLanguages,
		languageColors,
		upstream,
	};
}

/** The run of days with contributions that ends today, or yesterday while
 *  today has none yet (a streak is not broken until the day is over). */
export function streak(days: readonly ContribDay[]): number {
	let i = days.length - 1;
	if (i >= 0 && !days[i]!.count) i--;
	let n = 0;
	while (i >= 0 && days[i]!.count > 0) {
		n++;
		i--;
	}
	return n;
}

/** The part of the comb a desktop card shows: its body, 208 × 162 units.
 *  The named languages and the links are chosen from these days. */
const SEEN_H = 162;
export const seen = (x: number, y: number) => Math.abs(x - CX) < DESIGN_W / 2 && Math.abs(y - CY) < SEEN_H / 2;
/** Where a day can be a link: whole on every card, and clear of the
 *  label's halo, which would hide its icon. Across, a desktop body (every
 *  card is the same number of units wide). Down, from a desktop body's top
 *  (today is lower on a phone, so more shows above it there) to the
 *  smallest phone body's foot: today sits ~84px down its 104px, so 28 units
 *  show below it. A PR day that is not a link is a plain hex. */
const LINK_UP = 81;
const LINK_DOWN = 28;
/** The label's halo (its ::before, an ellipse sized from the label at rest),
 *  measured from the built page: centre and semi-axes in units from today,
 *  on the widest card (1440), the compact grid's narrowest (901) and phones
 *  (390, 360). Its units grow as the card shrinks, since the label's type
 *  does not shrink with it. */
const HALOS = [
	{ x: -59.3, y: -58.6, a: 79.3, b: 40.8 },
	{ x: -44.8, y: -73.4, a: 104.9, b: 54 },
	{ x: -49.3, y: -70, a: 96.3, b: 51.4 },
	{ x: -43.8, y: -77, a: 105.9, b: 56.6 },
];
/** Its core: out to where the halo has faded to a third (the gradient's
 *  84% stop, Github.astro). Measured against the icon's own reach. */
const HALO_CORE = 0.84;
const underHalo = (x: number, y: number) =>
	HALOS.some(
		(h) => ((x - CX - h.x) / (h.a + ICON_SIZE / 2)) ** 2 + ((y - CY - h.y) / (h.b + ICON_SIZE / 2)) ** 2 < HALO_CORE ** 2,
	);
export const linkable = (x: number, y: number) =>
	Math.abs(x - CX) < DESIGN_W / 2 - R && y > CY - LINK_UP + R && y < CY + LINK_DOWN - R && !underHalo(x, y);

export interface Link {
	/** Its day's spiral index. */
	i: number;
	up: Upstream;
	/** Its accessible name. */
	name: string;
	/** The day's fill class. */
	fill: string;
	/** The full-R hexagon, which takes the pointer; the day. */
	hit: string;
	hex: string;
	/** The PR icon's transform: the 16-unit glyph, centred in the hex at
	 *  ICON of its inner width. */
	icon: string;
}

export interface CardModel {
	streak: number;
	/** The card's main language (the one that leads the most days shown). */
	main: string | null;
	/** One path per fill class: the days that are not links, nor today. */
	paths: Array<{ cls: string; d: string }>;
	/** Today's hex, grown over its gutter (R_TODAY), unless today is a link
	 *  (then its link's hex is the grown one). */
	today: { cls: string; d: string } | null;
	links: Link[];
	/** Days inside a desktop card, for the comb's accessible name. */
	shown: number;
	/** The fills' colours, per theme, as CSS (./palette.ts). */
	css: string;
	data: ClientData;
}

/** A day's fill class: `fe` empty, `fp` contributions without a language,
 *  `fo1`–`fo4` another language by activity, `f01`–`f24` the named ones. */
const fillClass = (cls: string, count: number, shown: readonly string[]) =>
	cls === "empty"
		? "fe"
		: cls === "pr"
			? "fp"
			: cls === "other"
				? `fo${activityStep(count)}`
				: `f${shown.indexOf(cls)}${activityStep(count)}`;

export function cardModel(gh: GithubStats): CardModel | null {
	if (!gh.days.length) return null;
	const back = gh.days.slice().reverse(); // spiral order: today first
	const today = back[0]!.date;
	const cells = spiral(back.length)
		.map(([q, r], i) => {
			const [x, y] = centre(q, r);
			return { i, x, y, day: back[i]!, langs: gh.dayLanguages[back[i]!.date] };
		})
		.filter((c) => drawn(c.x, c.y));
	const inCard = cells.filter((c) => seen(c.x, c.y));

	const v = classify(inCard.map((c) => ({ count: c.day.count, langs: c.langs })));
	const { shown } = v;
	const table = paletteTable(shown, gh.languageColors);

	// Upstream PRs by day. Two on one day share its hex, which links the later.
	const upBy = new Map(gh.upstream.map((u) => [u.date, u]));

	const groups = new Map<string, string[]>();
	let todayHex: CardModel["today"] = null;
	const links: Link[] = [];
	for (const c of cells) {
		const fill = fillClass(v.classOf({ count: c.day.count, langs: c.langs }), c.day.count, shown);
		const up = upBy.get(c.day.date);
		if (up && linkable(c.x, c.y)) {
			links.push({
				i: c.i,
				up,
				name: `${up.repo} pull request #${up.number}, opened ${shortDate(up.date, today)}`,
				fill,
				hit: hexPath(c.x, c.y, R + 0.01),
				hex: hexPath(c.x, c.y, c.i === 0 ? R_TODAY : R_DRAWN),
				icon: `translate(${(c.x - ICON_SIZE / 2).toFixed(2)},${(c.y - ICON_SIZE / 2).toFixed(2)}) scale(${(ICON_SIZE / 16).toFixed(4)})`,
			});
			continue;
		}
		if (c.i === 0) {
			todayHex = { cls: fill, d: hexPath(c.x, c.y, R_TODAY) };
			continue;
		}
		const list = groups.get(fill) ?? [];
		list.push(hexPath(c.x, c.y, R_DRAWN));
		groups.set(fill, list);
	}
	links.sort((a, b) => a.i - b.i); // newest first: the tab order

	// Every language that led a day, for the label; the named ones take their
	// own swatch, the rest "other"'s.
	const langs = [
		...new Set(back.map((d) => v.dominant(gh.dayLanguages[d.date])).filter((k): k is string => !!k)),
	];

	return {
		streak: streak(gh.days),
		main: shown[0] ?? null,
		paths: [...groups].map(([cls, ds]) => ({ cls, d: ds.join("") })),
		today: todayHex,
		links,
		shown: inCard.length,
		css: paletteCss(table),
		data: {
			langs,
			days: back.map((d) => {
				const k = d.count ? v.dominant(gh.dayLanguages[d.date]) : null;
				return k ? langs.indexOf(k) : -1;
			}),
			swatch: langs.map((k) => (shown.includes(k) ? String(shown.indexOf(k)) : "o")),
			replay: replayData(gh, back, cells, links, table, (d) =>
				fillClass(v.classOf({ count: d.count, langs: gh.dayLanguages[d.date] }), d.count, shown),
			),
		},
	};
}

/** How many days back the entrance starts: a fortnight, enough to read as
 *  weather moving in, short enough to settle in about a second and a half. */
export const REPLAY_DAYS = 14;

/** The entrance's data (./shared.ts Replay): each drawn slot's day and the
 *  days before it back to REPLAY_DAYS further, as fill codes. */
function replayData(
	gh: GithubStats,
	back: readonly ContribDay[],
	cells: ReadonlyArray<{ i: number }>,
	links: readonly Link[],
	table: PaletteTable,
	fillOf: (d: ContribDay) => string,
): Replay | undefined {
	const n = Math.min(REPLAY_DAYS, back.length - 1);
	if (n < 1) return undefined;
	const last = Math.min(back.length, Math.max(...cells.map((c) => c.i)) + n + 1);
	const codes = Object.keys(table.light);
	const code = (cls: string) => String.fromCharCode(48 + Math.max(0, codes.indexOf(cls)));
	let seq = "";
	for (let i = 0; i < last; i++) seq += code(fillOf(back[i]!));
	const fwd = gh.days;
	return {
		n,
		seq,
		fills: {
			light: codes.map((c) => table.light[c]!),
			dark: codes.map((c) => table.dark[c]!),
		},
		up: links.map((l) => l.i),
		streaks: Array.from({ length: n + 1 }, (_, k) => streak(fwd.slice(0, fwd.length - k))),
		icon: PR_OPEN,
		iconSize: Number(ICON_SIZE.toFixed(3)),
	};
}

/** The PR icon inside an upstream day's hex: this share of the hex's inner
 *  (flat-to-flat) width, ~7.5 units: 7.5px on a desktop card, 6px on a
 *  phone's. The 16px glyph's 1.5-unit lines are thickened a little there
 *  (Github.astro, .wx-gh-glyph's stroke) so it still reads as two nodes and
 *  a branch, not a hairline sketch. */
const ICON = 0.65;
const ICON_SIZE = ICON * Math.sqrt(3) * R_DRAWN;

/** A language with no linguist colour: a neutral, which the ramp turns steel. */
const NO_COLOUR = "#888888";

/** Per theme: each fill class → [its colour, a PR icon's colour on it];
 *  and each swatch class → its colour. */
export interface PaletteTable {
	light: Record<string, [string, string]>;
	dark: Record<string, [string, string]>;
	swatch: Record<"light" | "dark", Record<string, string>>;
}

/**
 * The fills and swatches, for both themes: computed here, not tokens,
 * because they come from the languages in the data. A PR icon on a fill is
 * the ink or the card, whichever contrasts more with that step, so pale
 * steps take the ink and deep ones the card, in either theme.
 */
export function paletteTable(shown: readonly string[], colors: Record<string, string>): PaletteTable {
	const out: PaletteTable = { light: {}, dark: {}, swatch: { light: {}, dark: {} } };
	for (const theme of THEMES) {
		const t = THEME[theme];
		const fill = (cls: string, c: string) => {
			out[theme][cls] = [c, contrast(c, t.ink) >= contrast(c, t.card) ? t.ink : t.card];
		};
		fill("fe", t.empty);
		fill("fp", t.pr);
		const other = otherRamp(theme);
		other.forEach((c, s) => fill(`fo${s + 1}`, c));
		out.swatch[theme]["sw-o"] = other[2]!;
		resolveRamps(
			shown.map((name) => ({ name, color: colors[name] ?? NO_COLOUR })),
			theme,
		).forEach((r, k) => {
			r.ramp.forEach((c, s) => fill(`f${k}${s + 1}`, c));
			out.swatch[theme][`sw-${k}`] = r.ramp[2]!;
		});
	}
	return out;
}

/** The table as CSS: global selectors under the card's class (its paths,
 *  icons and swatches carry these classes), keyed on the theme attribute as
 *  every theme rule is. */
export function paletteCss(table: PaletteTable): string {
	let css = "";
	for (const theme of THEMES) {
		const rules: string[] = [];
		for (const [cls, [c, ic]] of Object.entries(table[theme]))
			rules.push(`.${cls}{fill:${c}}`, `.ic-${cls}{fill:${ic};stroke:${ic}}`);
		for (const [cls, c] of Object.entries(table.swatch[theme])) rules.push(`.${cls}{background:${c}}`);
		css += rules.map((rule) => `[data-theme="${theme}"] .wx-github ${rule}`).join("");
	}
	return css;
}
