// Hevy stats — read at build time from hevy.json (tools/hevy/fetch.mjs writes
// it nightly; tools/hevy/lib.mjs summarise() decides what is published) and
// shaped for Hevy.astro: the eight weeks as a chart (each week's height its
// effort, its colour its consistency), the Figure and the status reading for
// any week, and which layers of the muscle figure
// (public/hevy/layer-<layer>.webp) to show, how strongly, on any of the 56
// days. cardModel() computes all of it; the page renders today's and hands
// the rest to ./client.ts, which only looks it up as the chart is scrubbed.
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
 *  their heat, in lib.mjs (FIGURE_GROUPS, the same keys). */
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
// Each day's `heat` is each Hevy group's decayed work sets (lib.mjs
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
export const HEAT_WARM = 0.2;
export const HEAT_HOT = 0.45;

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

/** The figure's alt (today's heat): "Muscle heat over the last 3 weeks:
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

export const RAMP_STEPS = 5;

/** A week's colour, as CSS: its share of planned days hit across the ramp. */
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
	from: string;
	to: string;
	/** Work sets as a share of each exercise's best, summed (lib.mjs setEffort). */
	effort: number;
	/** Planned days (Tue–Sat) in the week, and how many were trained. */
	hit: number;
	planned: number;
}

export interface HevyStats {
	username: string;
	profileUrl: string;
	/** The week before the first, for the first week's change. */
	lead: Pick<Week, "from" | "to" | "effort">;
	/** Oldest first; the last ends today. */
	weeks: Week[];
	/** Per day of the weeks, oldest first: each group's heat that day. */
	days: Record<string, number>[];
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown, or = "") => (typeof v === "string" ? v : or);

const numbers = (v: unknown): Record<string, number> =>
	v && typeof v === "object"
		? Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === "number"))
		: {};

const isWeek = (w: unknown) => typeof (w as Week)?.from === "string" && typeof (w as Week)?.to === "string";

// Defensive: hevy.json is generated, but a partial file should render an
// empty card rather than throw the build. The days must be the weeks' days,
// so a short list is padded with empty ones.
export function getHevyStats(raw: unknown = data): HevyStats {
	const r = (raw ?? {}) as Record<string, unknown>;
	const weeks = (Array.isArray(r.weeks) ? r.weeks : []).filter(isWeek).map((w: Record<string, unknown>) => ({
		from: str(w.from),
		to: str(w.to),
		effort: num(w.effort),
		hit: num(w.hit),
		planned: num(w.planned),
	}));
	const days = Array.isArray(r.days) ? r.days : [];
	const lead = (r.lead ?? {}) as Record<string, unknown>;
	return {
		username: str(r.username),
		profileUrl: str(r.profileUrl, "https://hevy.com"),
		lead: { from: str(lead.from), to: str(lead.to), effort: num(lead.effort) },
		weeks,
		days: Array.from({ length: weeks.length * 7 }, (_, i) => numbers(days[i])),
	};
}

// ── The card ─────────────────────────────────────────────────────────────

/** Everything Hevy.astro renders and ./client.ts is handed. */
export interface CardModel {
	/** The chart's blocks: outline, colour, and the week in words. */
	blocks: { d: string; colour: string; label: string }[];
	/** The marker at today. */
	marker: { x: number };
	/** The chart's two ends. */
	ends: [string, string];
	/** Today: the Figure, the status reading, the figure and its alt. */
	today: WeekView & { figure: number[]; alt: string; day: number };
	data: ClientData;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function cardModel(h: HevyStats): CardModel | null {
	const n = h.weeks.length;
	if (!n) return null;
	const v = heights(h.weeks.map((w) => w.effort));
	const weeks: WeekView[] = h.weeks.map((w, i) => ({
		num: deltaLabel(w.effort, i ? h.weeks[i - 1]!.effort : h.lead.effort),
		hit: w.hit,
		planned: w.planned,
		colour: consistencyColour(w.hit, w.planned),
		range: `${shortDate(w.from)} – ${shortDate(w.to)}`,
	}));
	const data: ClientData = { start: h.weeks[0]!.from, v: v.map(round2), weeks, days: h.days.map(dayFigure) };
	const last = n - 1;
	const today = n * 7 - 1;
	const x = dayX(today, n);
	return {
		blocks: blockPaths(v).map((d, i) => ({
			d,
			colour: weeks[i]!.colour,
			label: `${weeks[i]!.range}: ${weeks[i]!.hit} of ${weeks[i]!.planned} planned days`,
		})),
		marker: { x: round2(x) },
		ends: [shortDate(h.weeks[0]!.from), "today"],
		today: { ...weeks[last]!, figure: data.days[today]!, alt: heatAlt(h.days[today]!), day: today },
		data,
	};
}

/** The chart's accessible name; its value is the day it shows
 *  (dayValueText). */
export const CHART_NAME = "Training, last 8 weeks: a block a week, as tall as its effort, as deep a blue as its planned days were kept";
export { dayValueText };
