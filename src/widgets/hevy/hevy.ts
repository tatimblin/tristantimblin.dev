// Hevy stats — read at build time from hevy.json (the nightly workflow pulls
// it from the data Worker; data/src/hevy/rules.ts summarise() decides what is published) and
// shaped for Hevy.astro: the eight calendar weeks as a chart (each week's
// height its effort, its colour its consistency, the week in progress with a
// faint projection of its whole), each week's Figure, and which layers of the
// muscle figure (public/hevy/layer-<layer>.webp) to show, how strongly, on
// each day up to yesterday. cardModel() computes all of it; the page
// renders the last day's and hands the rest to ./client.ts, which only looks
// it up as the chart is scrubbed.
import { addDays } from "@whois/domain/time";
import data from "../../data/hevy.json";
import {
	blockPaths,
	type ClientData,
	dayValueText,
	dayX,
	heights,
	LAYERS,
	type Layer,
	shortDate,
	type WeekView,
} from "./shared";

export { LAYERS, type Layer };

/** Hevy's muscle groups → the layers they light. Groups with no layer on the
 *  figure (forearms, lower back, full body, cardio…) are left out; so is
 *  their heat, in data/src/hevy/rules.ts (FIGURE_GROUPS, the same keys). */
export const GROUP_LAYERS: Record<string, readonly Layer[]> = {
	shoulders: ["shoulders"],
	chest: ["chest"],
	biceps: ["biceps"],
	triceps: ["triceps"],
	lats: ["lats"],
	upper_back: ["traps"],
	traps: ["traps"],
	abdominals: ["abdominals", "obliques"],
	quadriceps: ["quadriceps"],
	hamstrings: ["hamstrings"],
	glutes: ["glutes"],
	calves: ["calves"],
};

// ── Heat ─────────────────────────────────────────────────────────────────
// Each day's `heat` is each Hevy group's decayed work sets (rules.ts
// muscleHeat: a set counts in full that day, half three days on). The figure
// lights a layer by it, in Hevy's own blue, fully at HEAT_FULL; a layer under
// HEAT_OFF is left off, so a neglected muscle is just the grey body.

/** About twenty fresh sets light a muscle fully: few enough that a trained
 *  group reads hot, enough that the upper body is not pinned at full every
 *  day and scrubbing the weeks visibly changes it. */
export const HEAT_FULL = 20;
/** Below this level a layer is not drawn at all. */
export const HEAT_OFF = 0.06;
/** Three steps, so a glance reads hot, warm and cooling apart: a layer is
 *  full from HEAT_HOT, half from HEAT_WARM, faint below that. */
const HEAT_WARM = 0.2;
const HEAT_HOT = 0.45;

/** A heat as a layer's level, 0–1. */
export const heatLevel = (heat: number) => (heat > 0 ? Math.min(1, heat / HEAT_FULL) : 0);

/** Each layer's level, in LAYERS order. A layer two groups feed (traps:
 *  upper_back and traps) takes the hotter, not the sum: one set is often
 *  credited to both, and adding them would count it twice. Off layers are
 *  left out. */
export function heatLayers(heat: Record<string, number>): Partial<Record<Layer, number>> {
	const max: Partial<Record<Layer, number>> = {};
	for (const [group, h] of Object.entries(heat)) {
		for (const layer of GROUP_LAYERS[group] ?? []) max[layer] = Math.max(max[layer] ?? 0, h);
	}
	return Object.fromEntries(
		LAYERS.filter((l) => heatLevel(max[l] ?? 0) >= HEAT_OFF).map((l) => [l, heatLevel(max[l]!)]),
	);
}

/** A lit layer's opacity, in three steps: faint (cooling), half (warm),
 *  full (hot). A smooth ramp put every worked muscle near full. */
export const layerOpacity = (level: number) =>
	level >= HEAT_HOT ? 1 : level >= HEAT_WARM ? 0.55 : level >= HEAT_OFF ? 0.25 : 0;

/** A day's figure: each layer's opacity, in LAYERS order (0 = off). */
export const dayFigure = (heat: Record<string, number>): number[] => {
	const levels = heatLayers(heat);
	return LAYERS.map((l) => layerOpacity(levels[l] ?? 0));
};

// ── Words ────────────────────────────────────────────────────────────────

/** Groups as a sentence says them. */
const GROUP_NAMES: Record<string, string> = {
	upper_back: "upper back",
	abdominals: "abs",
	quadriceps: "quads",
};
const groupName = (g: string) => GROUP_NAMES[g] ?? g.replace(/_/g, " ");
/** "a", "a and b", "a, b and c". */
const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** The figure's regions, for the alt's "legs cooling". */
const REGIONS: [string, string[]][] = [
	["chest", ["chest"]],
	["shoulders", ["shoulders"]],
	["back", ["lats", "upper_back", "traps"]],
	["arms", ["biceps", "triceps"]],
	["core", ["abdominals"]],
	["legs", ["quadriceps", "hamstrings", "glutes", "calves"]],
];
/** Under a quarter lit, a region is cooling. */
const COOLING = 0.25;

/** The figure's alt (a day's heat): "Muscle heat over the last 3 weeks:
 *  chest and shoulders hottest; legs and core cooling". The hottest are the
 *  figure's groups at three quarters of the top one or more (three at most). */
export function heatAlt(heat: Record<string, number>): string {
	const lead = "Muscle heat over the last 3 weeks";
	const shown = Object.entries(heat)
		.filter(([g, h]) => GROUP_LAYERS[g] && heatLevel(h) >= HEAT_OFF)
		.sort(([, a], [, b]) => b - a);
	if (!shown.length) return `${lead}: nothing trained`;
	const top = shown[0]![1];
	const hottest = shown.filter(([, h]) => h >= 0.75 * top).slice(0, 3).map(([g]) => g);
	const level = (gs: string[]) => Math.max(0, ...gs.map((g) => heatLevel(heat[g] ?? 0)));
	const cooling = REGIONS.filter(([, gs]) => !gs.some((g) => hottest.includes(g)) && level(gs) < COOLING).map(
		([name]) => name,
	);
	return `${lead}: ${list(hottest.map(groupName))} hottest${cooling.length ? `; ${list(cooling)} cooling` : ""}`;
}

/** A week's effort against the week before: "↑12%", "↓3%", "±0%"; "–" with
 *  nothing before it to compare to. */
export function deltaLabel(now: number, before: number): string {
	if (!(before > 0)) return "–";
	const pct = Math.round(((now - before) / before) * 100);
	return pct === 0 ? "±0%" : `${pct > 0 ? "↑" : "↓"}${Math.abs(pct)}%`;
}

// ── Consistency ──────────────────────────────────────────────────────────
// A week's colour is how many of its planned days were trained, on a FIXED
// scale (0 to all of them), so a colour means the same in every week: the
// figure's blue, pale for none to deep for all. The five steps are the
// card's --hv-ramp-0..4 (Hevy.astro); a count between two steps mixes them.

const RAMP_STEPS = 5;

/** A week's colour, as CSS: its share of planned days hit across the ramp.
 *  A week with no planned day yet (in progress, Monday only) is the palest:
 *  not a miss, just nothing to count. */
export function consistencyColour(hit: number, planned: number): string {
	const t = planned > 0 ? Math.min(1, Math.max(0, hit / planned)) : 0;
	const s = t * (RAMP_STEPS - 1);
	const i = Math.min(RAMP_STEPS - 2, Math.floor(s));
	const f = Math.round((s - i) * 100);
	if (f === 0) return `var(--hv-ramp-${i})`;
	if (f === 100) return `var(--hv-ramp-${i + 1})`;
	return `color-mix(in oklch, var(--hv-ramp-${i}) ${100 - f}%, var(--hv-ramp-${i + 1}))`;
}

// ── The data ─────────────────────────────────────────────────────────────

export interface Week {
	/** Its Monday and Sunday. */
	from: string;
	to: string;
	/** Its days up to the chart's last: 7, fewer in the week in progress. */
	elapsed: number;
	/** Work sets as a share of each exercise's best, summed over those days
	 *  (rules.ts setEffort). */
	effort: number;
	/** The week before's, over its first `elapsed` days: like for like. */
	before: number;
	/** Planned days (Tue–Sat) among its days so far, how many of them were
	 *  trained, and its planned days in all. */
	hit: number;
	planned: number;
	plan: number;
}

export interface HevyStats {
	username: string;
	profileUrl: string;
	/** Oldest first, Monday to Sunday, back to back; the last is the week of
	 *  the day before the fetch, and has its days up to that one. */
	weeks: Week[];
	/** Per day of the weeks up to the last, oldest first: each group's heat
	 *  that day. */
	days: Record<string, number>[];
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, or = "") => (typeof v === "string" ? v : or);

const numbers = (v: Record<string, unknown>): Record<string, number> =>
	Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => isNum(e[1])));

/** A Monday-to-Sunday week, the day after the one before it (none before
 *  the first), all its days in but the last week's. */
const isWeek = (w: unknown, i: number, all: unknown[]): w is Week => {
	const before = all[i - 1] as Week | undefined;
	return (
		isObject(w) &&
		isDate(w.from) &&
		new Date(`${w.from}T12:00:00Z`).getUTCDay() === 1 &&
		w.to === addDays(w.from, 6) &&
		(!before || w.from === addDays(before.to, 1)) &&
		Number.isInteger(w.elapsed) &&
		(w.elapsed as number) >= 1 &&
		(w.elapsed as number) <= 7 &&
		(i === all.length - 1 || w.elapsed === 7) &&
		isNum(w.effort) &&
		isNum(w.before) &&
		isNum(w.hit) &&
		isNum(w.planned) &&
		isNum(w.plan)
	);
};

// Defensive: hevy.json is generated, but a broken file should render the
// empty card rather than throw the build. A day's date is its place in the
// list (the first week's first day + i), so a file whose weeks are not whole
// and back to back, or whose days are not exactly theirs, is refused whole
// rather than shown with its dates shifted.
export function getHevyStats(raw: unknown = data): HevyStats {
	const r = isObject(raw) ? raw : {};
	const rawWeeks = Array.isArray(r.weeks) ? r.weeks : [];
	const rawDays = Array.isArray(r.days) ? r.days : [];
	const whole =
		rawWeeks.every(isWeek) &&
		rawDays.length === (rawWeeks.length ? (rawWeeks.length - 1) * 7 + (rawWeeks.at(-1) as Week).elapsed : 0) &&
		rawDays.every(isObject);
	return {
		username: str(r.username),
		profileUrl: str(r.profileUrl, "https://hevy.com"),
		weeks: whole
			? rawWeeks.map(({ from, to, elapsed, effort, before, hit, planned, plan }: Week) => ({
					from,
					to,
					elapsed,
					effort,
					before,
					hit,
					planned,
					plan,
				}))
			: [],
		days: whole ? rawDays.map(numbers) : [],
	};
}

/** The week in progress's whole-week effort, as the card projects it: its
 *  effort so far at the pace of its planned days so far (so far × planned
 *  days in all ÷ planned days so far), or, with none of them yet, the week
 *  before's. Never under what is done, nor over `cap` (the most of any
 *  whole week: a projection does not claim a record). A whole week is its
 *  effort. */
export function projectedEffort(w: Week, lastWeek: number, cap: number): number {
	if (w.elapsed >= 7) return w.effort;
	const full = w.planned > 0 ? (w.effort * w.plan) / w.planned : lastWeek;
	return Math.max(w.effort, Math.min(full, cap));
}

// ── The card ─────────────────────────────────────────────────────────────

/** Everything Hevy.astro renders and ./client.ts is handed. */
export interface CardModel {
	/** The chart's blocks: outline and colour; the week in progress also its
	 *  projected whole (`ghost`), the block cut to that height, drawn faint
	 *  behind it. */
	blocks: { d: string; colour: string; ghost?: string }[];
	/** The marker at the last day. */
	marker: { x: number };
	/** The chart's two ends: the first day and the last (yesterday). */
	ends: [string, string];
	/** The last day, as the card shows it at rest: its week's Figure, the
	 *  figure and its alt. */
	latest: { num: string; figure: number[]; alt: string; day: number };
	data: ClientData;
}

export function cardModel(h: HevyStats): CardModel | null {
	const n = h.weeks.length;
	if (!n) return null;
	const weeks: WeekView[] = h.weeks.map((w) => ({
		num: deltaLabel(w.effort, w.before),
		hit: w.hit,
		planned: w.planned,
		partial: w.elapsed < 7,
		range: `${shortDate(w.from)} – ${shortDate(w.to)}`,
	}));
	const data: ClientData = { start: h.weeks[0]!.from, weeks, days: h.days.map(dayFigure) };
	const last = h.days.length - 1;
	const efforts = h.weeks.map((w) => w.effort);
	const now = h.weeks.at(-1)!;
	const cap = Math.max(0, ...h.weeks.filter((w) => w.elapsed >= 7).map((w) => w.effort));
	const projected = projectedEffort(now, h.weeks.at(-2)?.effort ?? now.before, cap);
	// One scale for both, so the solid block is its real share of the chart.
	const scale = [...efforts, projected];
	const solid = heights(scale).slice(0, n);
	const ghost = projected > now.effort ? blockPaths([...solid.slice(0, -1), heights(scale)[n]!])[n - 1] : undefined;
	return {
		blocks: blockPaths(solid).map((d, i) => ({
			d,
			colour: consistencyColour(h.weeks[i]!.hit, h.weeks[i]!.planned),
			...(i === n - 1 && ghost ? { ghost } : {}),
		})),
		marker: { x: Math.round(dayX(last, n) * 100) / 100 },
		ends: [shortDate(h.weeks[0]!.from), shortDate(addDays(h.weeks[0]!.from, last))],
		latest: { num: weeks.at(-1)!.num, figure: data.days[last]!, alt: heatAlt(h.days[last]!), day: last },
		data,
	};
}

/** The chart's accessible name; its value is the day it shows
 *  (dayValueText). */
export const CHART_NAME =
	"Training, last 8 weeks: a block a week, as tall as its effort, as deep a blue as its planned days were kept; this week so far, with a faint projection of its whole";
export { dayValueText };
