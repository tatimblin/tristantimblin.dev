#!/usr/bin/env bun
/**
 * Builds the Hevy widget's muscle figure from the licensed GymVisual
 * illustration ("By MAJOR MUSCLE GROUPS Muscle body male (slightly rotate)",
 * Colored Grey, order DRNKCDGIZ, 2026-12-02).
 *
 * The source paints each muscle group its own legend color over a grey body.
 * This script rotates every painted pixel's hue to one blue, keeping its
 * saturation and shading, and splits the result by group:
 *   public/hevy/base.webp            the whole figure, color removed
 *   public/hevy/layer-<group>.webp   that group's muscles in blue, soft-edged
 * each at WIDTH and again at SMALL (base-320.webp, …). The card stacks the
 * layers on the base, each at an opacity from the data; an unworked group
 * shows the grey base.
 *
 * SOFT, NOT CLASSIFIED: a pixel's colour weight comes from its own saturation
 * at full resolution, so the illustrator's anti-aliased outlines survive. The
 * group label only says which layer a pixel goes to, and is smoothed on a
 * coarse grid where blockiness cannot show. Everything is downscaled last.
 *
 * THE SOURCE STAYS OUT OF GIT: it lives in media-src/hevy-figure/ (gitignored)
 * and only these web-size derivatives are committed.
 *
 *   bun tools/hevy/figure/build.ts
 */
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const SOURCE = root("media-src/hevy-figure/source.png");
const OUT = root("public/hevy");

const WIDTH = 640; // ~2x the card's figure at its largest (~325 CSS px, a 900px window)
// The figure is ~145 CSS px wide on a desktop and ~105 on a phone, so this
// half size serves most screens at 2x; Hevy.astro's srcset picks.
const SMALL = 320;
const FIGURE_BOTTOM = 0.655; // the figures end above the legend
const GRID = 6; // source px per label cell

// Legend swatches, sampled from the source, under Hevy's group names.
type RGB = [number, number, number];
const LEGEND: Record<string, RGB> = {
	biceps: [0, 128, 0],
	triceps: [0, 62, 45],
	shoulders: [255, 255, 0],
	chest: [255, 0, 0],
	traps: [128, 128, 0],
	lats: [129, 196, 0],
	abdominals: [255, 128, 0],
	obliques: [147, 70, 0],
	glutes: [0, 255, 255],
	quadriceps: [0, 0, 255],
	hamstrings: [0, 0, 104],
	calves: [179, 0, 128],
};
const GROUPS = Object.keys(LEGEND);

// Shading makes same-hue pairs (delts/traps, quads/hamstrings) collide, so
// each view only competes the groups it shows.
const FRONT = new Set(["biceps", "shoulders", "chest", "abdominals", "obliques", "quadriceps", "calves"]);
// The front's upper body also shows a strip of upper traps beside the neck
// and of lats under each armpit. They are told apart from the delts by hue
// further down, not by the value-weighted match. UPPER_END (a fraction of the
// figure height, below the elbows and above the groin) keeps that and every
// other front upper-body fix off the legs.
const FRONT_UPPER = new Set([...FRONT, "traps", "lats"]);
const UPPER_END = 0.42;
const BACK = new Set(["triceps", "shoulders", "traps", "lats", "obliques", "glutes", "quadriceps", "hamstrings", "calves"]);

// The back upper body: the groups the back-only fixes below are scoped to.
const BACK_UPPER = new Set(["biceps", "triceps", "shoulders", "traps", "lats"].map((g) => GROUPS.indexOf(g)));

// Hevy's share-card blue: midtones near #2f86ea-#3d95f5 (h 212°, s ~0.78,
// v ~0.92), highlights rolling off to white. Every region's normalisation
// lands its mean paint on BLUE_S/BLUE_V, so all groups match at brightness(1).
const BLUE_HUE = 208 / 360; // the Hevy reference's primary blue, ~#5592c8
const BLUE_S = 0.64, BLUE_V = 0.83;
// Body: near-white with a faint cool cast, so it reads clean on the dark card.
const BODY_TINT = [0.95, 0.97, 1];
const BODY_V = 0.86; // where painted groups land in the base: the body's own light grey
// The darkest the base may go: the art's near-black hair and deep shadows are
// lifted to a soft grey so the figure stays faint, like the blue on it.
const BLACK_FLOOR = 0.38;

function rgbToHsv(r: number, g: number, b: number): RGB {
	const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
	let h = 0;
	if (d) {
		if (max === r) h = ((g - b) / d + 6) % 6;
		else if (max === g) h = (b - r) / d + 2;
		else h = (r - g) / d + 4;
	}
	return [h / 6, max ? d / max : 0, max / 255];
}

function hsvToRgb(h: number, s: number, v: number): RGB {
	const i = Math.floor(h * 6), f = h * 6 - i;
	const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
	const [r, g, b] = ([[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]] as RGB[])[i % 6];
	return [r * 255, g * 255, b * 255];
}

const smoothstep = (a: number, b: number, x: number) => {
	const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

// Nearest swatch on hue (as a vector, so red wraps) plus value.
const feature = (h: number, v: number) => [Math.cos(h * 2 * Math.PI) * 2, Math.sin(h * 2 * Math.PI) * 2, v * 0.9];
const LEGEND_HSV = GROUPS.map((g) => rgbToHsv(...LEGEND[g]));
const LEGEND_F = LEGEND_HSV.map(([h, , v]) => feature(h, v));
function nearest(h: number, v: number, allowed: Set<string>): number {
	const f = feature(h, v);
	let best = -1, bestD = Infinity;
	for (let k = 0; k < GROUPS.length; k++) {
		if (!allowed.has(GROUPS[k])) continue;
		const lf = LEGEND_F[k];
		const d = (f[0] - lf[0]) ** 2 + (f[1] - lf[1]) ** 2 + (f[2] - lf[2]) ** 2;
		if (d < bestD) { bestD = d; best = k; }
	}
	return best;
}

const meta = await sharp(SOURCE).metadata();
const { data, info } = await sharp(SOURCE)
	.extract({ left: 0, top: 0, width: meta.width, height: Math.round(meta.height * FIGURE_BOTTOM) })
	.ensureAlpha()
	.raw()
	.toBuffer({ resolveWithObject: true });
const { width, height } = info;
const n = width * height;

// ── Labels, on a coarse grid ───────────────────────────────────────────────
// Each cell votes with its clearly painted pixels; a majority filter then
// irons out cells that shading pushed to a neighbour's colour.
const gw = Math.ceil(width / GRID), gh = Math.ceil(height / GRID);
const votes = new Uint16Array(gw * gh * GROUPS.length);
const TRICEPS = GROUPS.indexOf("triceps");
const vSum = new Float32Array(gw * gh), vCount = new Uint16Array(gw * gh), sSum = new Float32Array(gw * gh);
const hCos = new Float32Array(gw * gh), hSin = new Float32Array(gw * gh);
// Hue from the deeply painted pixels only: the pale, feathered fringe where
// paint meets the white fascia drifts warm and would read as a neighbour.
const hCosDeep = new Float32Array(gw * gh), hSinDeep = new Float32Array(gw * gh);
const seam = new Uint16Array(gw * gh);
for (let y = 0; y < height; y++) {
	for (let x = 0; x < width; x++) {
		const o = (y * width + x) * 4;
		if (data[o + 3] < 128) continue;
		const [h, s, v] = rgbToHsv(data[o], data[o + 1], data[o + 2]);
		// The back triceps' white sheen is still faintly tinted at its own hue
		// (the grey body is not), so it votes too, or it leaves a grey notch.
		if (x >= width / 2 && s >= 0.07 && s < 0.3 && v >= 0.12 && h * 360 >= 122 && h * 360 <= 145) {
			votes[(((y / GRID) | 0) * gw + ((x / GRID) | 0)) * GROUPS.length + TRICEPS]++;
			continue;
		}
		if (s < 0.3 || v < 0.12) continue;
		// The back's upper arm shows a strip painted biceps green between the
		// triceps (near 131°) and the lats; nearest-swatch would call it lats.
		const backBiceps = x >= width / 2 && h * 360 > 95 && h * 360 < 121;
		// The front shows the triceps too: a dark strip down the outside of each
		// upper arm, painted the back triceps' hue (near 131°; biceps sit near
		// 112°). Triceps is not a front group, so nearest-swatch put that strip
		// in the biceps (and the delts' lower tips), a near-black streak there.
		const frontTriceps = x < width / 2 && y < height * UPPER_END && h * 360 >= 122 && h * 360 <= 145;
		const k = backBiceps ? GROUPS.indexOf("biceps") : frontTriceps ? TRICEPS : nearest(h, v, x >= width / 2 ? BACK : y < height * UPPER_END ? FRONT_UPPER : FRONT);
		const c = ((y / GRID) | 0) * gw + ((x / GRID) | 0);
		votes[c * GROUPS.length + k]++;
		vSum[c] += v; sSum[c] += s; vCount[c]++;
		hCos[c] += Math.cos(h * 2 * Math.PI); hSin[c] += Math.sin(h * 2 * Math.PI);
		// The brown outline the illustrator draws between back muscles.
		if (x >= width / 2 && h * 360 >= 30 && h * 360 <= 58) seam[c]++;
		if (s >= 0.55) { hCosDeep[c] += Math.cos(h * 2 * Math.PI); hSinDeep[c] += Math.sin(h * 2 * Math.PI); }
	}
}
const cell = new Int8Array(gw * gh).fill(-1);
for (let c = 0; c < gw * gh; c++) {
	let best = -1, max = 0;
	for (let k = 0; k < GROUPS.length; k++) {
		const v = votes[c * GROUPS.length + k];
		if (v > max) { max = v; best = k; }
	}
	cell[c] = best;
}
const smooth = new Int8Array(cell);
for (let cy = 0; cy < gh; cy++) {
	for (let cx = 0; cx < gw; cx++) {
		const counts = new Uint8Array(GROUPS.length);
		let any = 0;
		for (let dy = -2; dy <= 2; dy++) {
			for (let dx = -2; dx <= 2; dx++) {
				const yy = cy + dy, xx = cx + dx;
				if (yy < 0 || xx < 0 || yy >= gh || xx >= gw) continue;
				const k = cell[yy * gw + xx];
				if (k >= 0) { counts[k]++; any++; }
			}
		}
		if (!any) continue;
		let best = 0;
		for (let k = 1; k < GROUPS.length; k++) if (counts[k] > counts[best]) best = k;
		smooth[cy * gw + cx] = best;
	}
}
// Families: delts/traps, abs/obliques and quads/hamstrings share a hue and
// differ only in value, so shading flips pixels between them INSIDE one
// muscle, and each half is brightened against a different swatch: a seam.
// Instead, each connected region of a family (the art's white seams keep
// muscles apart) takes one group, by its average value.
const FAMILIES = [
	["shoulders", "traps", "lats"],
	["abdominals", "obliques"],
	["quadriceps", "hamstrings"],
].map((pair) => pair.map((g) => GROUPS.indexOf(g)));
const familyOf = new Int8Array(GROUPS.length).fill(-1);
FAMILIES.forEach((pair, f) => pair.forEach((k) => (familyOf[k] = f)));
{
	const seen = new Uint8Array(gw * gh);
	for (let start = 0; start < gw * gh; start++) {
		const f = smooth[start] < 0 ? -1 : familyOf[smooth[start]];
		if (seen[start] || f < 0) continue;
		const region = [start];
		seen[start] = 1;
		let vs = 0, vc = 0;
		for (let q = 0; q < region.length; q++) {
			const c = region[q], cx = c % gw, cy = (c / gw) | 0;
			vs += vSum[c]; vc += vCount[c];
			for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
				const xx = cx + dx, yy = cy + dy;
				if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
				const nc = yy * gw + xx;
				if (seen[nc] || smooth[nc] < 0 || familyOf[smooth[nc]] !== f) continue;
				seen[nc] = 1; region.push(nc);
			}
		}
		// Both members must be shown in this view; otherwise keep the one that is.
		const side = (start % gw) < gw / 2 ? FRONT : BACK;
		// Back delts/traps/lats differ by hue, not value (yellow delts are painted
		// in shadow, so their mean value lands on the traps swatch). Leave them
		// to the per-cell hue split below.
		if (side === BACK && f === 0) {
			for (const c of region) smooth[c] = GROUPS.indexOf("traps");
			continue;
		}
		// The front's delts, traps and lats get their own pass below.
		if (side === FRONT && f === 0) continue;
		const options = FAMILIES[f].filter((k) => side.has(GROUPS[k]));
		const mean = vc ? vs / vc : 0;
		let pick = options[0];
		for (const k of options)
			if (Math.abs(LEGEND_HSV[k][2] - mean) < Math.abs(LEGEND_HSV[pick][2] - mean)) pick = k;
		for (const c of region) smooth[c] = pick;
	}
}

// Back delts, traps and lats come out of the family step as one region (the
// delts touch the traps at the acromion). Yellow delts are far off in hue
// (near 52°, sampled from the source), so each cell's mean hue, which averages
// away most shading, takes them with a fixed cut.
//
// Olive traps (near 70°) and green lats (near 81°) are too close for a
// per-cell cut: a lat's feathered medial edge drifts to 73°. But the art
// outlines them with a brown seam, so the seam splits the rest into
// connected patches, and each patch takes one group by its mean hue. (A fixed
// cut: Otsu on the cell histogram locks onto the seam cells instead.)
{
	const SHOULDERS = GROUPS.indexOf("shoulders"), TRAPS = GROUPS.indexOf("traps"), LATS = GROUPS.indexOf("lats");
	const DELT_CUT = 61, DELT_MIN = 400, SEAM = 3, TRAP_LAT_CUT = 75.5;
	// Back view only; the front has its own pass below.
	const inFamily = (c: number) => c % gw >= gw / 2 && (smooth[c] === TRAPS || smooth[c] === LATS);
	const hueOf = (c: number) => {
		const deep = hCosDeep[c] || hSinDeep[c];
		const hue = deep ? Math.atan2(hSinDeep[c], hCosDeep[c]) : Math.atan2(hSin[c], hCos[c]);
		return ((hue * 180) / Math.PI + 360) % 360;
	};
	const neighbours4 = (c: number) => {
		const cx = c % gw, cy = (c / gw) | 0, out: number[] = [];
		if (cx > 0) out.push(c - 1);
		if (cx < gw - 1) out.push(c + 1);
		if (cy > 0) out.push(c - gw);
		if (cy < gh - 1) out.push(c + gw);
		return out;
	};
	const flood = (start: number, ok: (c: number) => boolean, seen: Uint8Array) => {
		const region = [start];
		seen[start] = 1;
		for (let q = 0; q < region.length; q++)
			for (const nc of neighbours4(region[q])) if (!seen[nc] && ok(nc)) { seen[nc] = 1; region.push(nc); }
		return region;
	};

	// Delts: per-cell cut, a 5×5 majority, then only big patches survive (a
	// small one is a shaded strip of trap that dipped under the cut).
	const cells = [];
	for (let c = 0; c < gw * gh; c++) if (inFamily(c)) cells.push(c);
	const delt = new Uint8Array(gw * gh);
	for (const c of cells) if (vCount[c] && hueOf(c) <= DELT_CUT) delt[c] = 1;
	const isDelt = new Uint8Array(gw * gh);
	for (const c of cells) {
		const cx = c % gw, cy = (c / gw) | 0;
		let d = 0, o = 0;
		for (let dy = -2; dy <= 2; dy++)
			for (let dx = -2; dx <= 2; dx++) {
				const xx = cx + dx, yy = cy + dy;
				if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
				const nc = yy * gw + xx;
				if (!inFamily(nc)) continue;
				if (delt[nc]) d++; else o++;
			}
		isDelt[c] = d > o ? 1 : 0;
	}
	const seenD = new Uint8Array(gw * gh);
	for (const c of cells) {
		if (seenD[c] || !isDelt[c]) continue;
		const region = flood(c, (nc) => isDelt[nc] === 1, seenD);
		if (region.length < DELT_MIN) for (const r of region) isDelt[r] = 0;
	}

	// Seam-bounded patches, each labelled whole by its pixel-weighted mean hue.
	const open = (c: number) => inFamily(c) && !isDelt[c] && seam[c] < SEAM;
	const label = new Int8Array(gw * gh).fill(-1);
	const seenP = new Uint8Array(gw * gh);
	for (const c of cells) {
		if (seenP[c] || !open(c)) continue;
		const region = flood(c, open, seenP);
		let cs = 0, sn = 0;
		for (const r of region) { cs += hCosDeep[r]; sn += hSinDeep[r]; }
		if (!cs && !sn) continue;
		const hue = ((Math.atan2(sn, cs) * 180) / Math.PI + 360) % 360;
		for (const r of region) label[r] = hue <= TRAP_LAT_CUT ? TRAPS : LATS;
	}
	// Seam cells (and empty patches) grow in from the labelled patches around them.
	for (let changed = true; changed;) {
		changed = false;
		const next = new Int8Array(label);
		for (const c of cells) {
			if (isDelt[c] || label[c] >= 0) continue;
			let t = 0, l = 0;
			for (const nc of neighbours4(c)) { if (label[nc] === TRAPS) t++; else if (label[nc] === LATS) l++; }
			if (t || l) { next[c] = t >= l ? TRAPS : LATS; changed = true; }
		}
		label.set(next);
	}
	for (const c of cells) smooth[c] = isDelt[c] ? SHOULDERS : label[c] >= 0 ? label[c] : TRAPS;
}

let QH_CUT = 234; // the back quads/hamstrings hue cut, set below
// Quads and hamstrings touch on the back thigh (the outer vastus lateralis
// runs into the biceps femoris), so the family step gives them one label.
// Like traps/lats they differ in hue: the art paints back quads azure (~222°)
// and hamstrings violet-blue (~242°). Split back-view cells of the family on
// their mean hue, at Otsu's threshold.
{
	const QUADS = GROUPS.indexOf("quadriceps"), HAMS = GROUPS.indexOf("hamstrings");
	const cells: [number, number][] = [];
	for (let c = 0; c < gw * gh; c++) {
		if ((smooth[c] !== QUADS && smooth[c] !== HAMS) || c % gw < gw / 2) continue;
		// Cells the majority filter filled have no hue of their own (-1).
		cells.push([c, vCount[c] ? ((Math.atan2(hSin[c], hCos[c]) * 180) / Math.PI + 360) % 360 : -1]);
	}
	const hist = new Float64Array(361);
	for (const [, hue] of cells) if (hue >= 200 && hue <= 280) hist[Math.round(hue)]++;
	let total = 0, sumAll = 0;
	hist.forEach((v, i) => { total += v; sumAll += i * v; });
	let wB = 0, sumB = 0, bestT = 232, bestVar = -1;
	for (let t = 200; t <= 280; t++) {
		wB += hist[t];
		if (!wB || wB === total) continue;
		sumB += t * hist[t];
		const mB = sumB / wB, mF = (sumAll - sumB) / (total - wB);
		const between = wB * (total - wB) * (mB - mF) ** 2;
		if (between > bestVar) { bestVar = between; bestT = t; }
	}
	const pass = new Int8Array(smooth);
	for (const [c, hue] of cells) pass[c] = hue <= bestT ? QUADS : HAMS;
	// A muscle's dark outline drags its edge cells' hue toward violet, which
	// rings each quad strip in hamstrings. Edge cells (touching anything outside
	// the family) and hueless cells take the label of the nearest inner cell.
	// But where a quad strip narrows to two cells (the outer thigh, toward the
	// knee) every cell of it is an edge cell, and the whole lower strip went to
	// the hamstrings beside it: ragged blue flecks in the hamstrings layer, the
	// quad strip cut short. An edge cell whose deeply painted pixels clearly
	// sit on one side of the cut (DEEP_MARGIN degrees) keeps that label; the
	// outline only greys and darkens its pixels, it does not deepen them.
	const DEEP_MARGIN = 3;
	const inFamily = (c: number) => smooth[c] === QUADS || smooth[c] === HAMS;
	const isEdge = new Uint8Array(gw * gh);
	const queue: number[] = [];
	for (const [c, hue] of cells) {
		const cx = c % gw, cy = (c / gw) | 0;
		const deep = hCosDeep[c] || hSinDeep[c] ? ((Math.atan2(hSinDeep[c], hCosDeep[c]) * 180) / Math.PI + 360) % 360 : -1;
		if (deep >= 200 && deep <= 280 && Math.abs(deep - bestT) >= DEEP_MARGIN) {
			pass[c] = deep <= bestT ? QUADS : HAMS;
			queue.push(c);
			continue;
		}
		if (hue < 0) isEdge[c] = 1;
		for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
			const xx = cx + dx, yy = cy + dy;
			if (xx < 0 || yy < 0 || xx >= gw || yy >= gh || !inFamily(yy * gw + xx)) { isEdge[c] = 1; break; }
		}
		if (!isEdge[c]) queue.push(c);
	}
	for (let q = 0; q < queue.length; q++) {
		const c = queue[q], cx = c % gw, cy = (c / gw) | 0;
		for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
			const xx = cx + dx, yy = cy + dy;
			if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
			const nc = yy * gw + xx;
			if (!isEdge[nc] || !inFamily(nc)) continue;
			isEdge[nc] = 0; pass[nc] = pass[c]; queue.push(nc);
		}
	}
	// A 3x3 majority, not 5x5: the outer quad strip narrows to two cells
	// near the knee and a wider window would erase it.
	for (const [c] of cells) {
		const cx = c % gw, cy = (c / gw) | 0;
		let q = 0, hm = 0;
		for (let dy = -1; dy <= 1; dy++)
			for (let dx = -1; dx <= 1; dx++) {
				const xx = cx + dx, yy = cy + dy;
				if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
				const k = pass[yy * gw + xx];
				if (k === QUADS) q++; else if (k === HAMS) hm++;
			}
		smooth[c] = q > hm ? QUADS : HAMS;
	}
	QH_CUT = bestT;
	console.log(`quads/hamstrings split at ${bestT}°`);
}

// The thighs' dark violet outlines read as calves, and the first majority
// filter kept them: it counted quads and hamstrings pixels apart, so a thin
// calves line could out-vote both halves of the split family. Now that the
// family is resolved, recount: a calves or glutes cell out-voted in its 5x5
// window by another leg group joins that group.
{
	const LEGS = ["glutes", "quadriceps", "hamstrings", "calves"].map((g) => GROUPS.indexOf(g));
	const THIN = ["glutes", "calves"].map((g) => GROUPS.indexOf(g));
	const pass = new Int8Array(smooth);
	for (let c = 0; c < gw * gh; c++) {
		if (!THIN.includes(pass[c])) continue;
		const cx = c % gw, cy = (c / gw) | 0;
		const counts = new Map(LEGS.map((k) => [k, 0]));
		for (let dy = -2; dy <= 2; dy++)
			for (let dx = -2; dx <= 2; dx++) {
				const xx = cx + dx, yy = cy + dy;
				if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
				const k = pass[yy * gw + xx];
				if (counts.has(k)) counts.set(k, (counts.get(k) ?? 0) + 1);
			}
		let best = pass[c];
		for (const [k, v] of counts) if (v > (counts.get(best) ?? 0)) best = k;
		smooth[c] = best;
	}
}

// ── Front shoulder girdle ──────────────────────────────────────────────────
// Front view, above UPPER_END only: the delts, the traps and lats beside
// them, and the outlines between all of these and the pecs and biceps.
const inFrontUpper = (c: number) => c % gw < gw / 2 && c / gw < gh * UPPER_END;
const meanHue = (c: number) => ((Math.atan2(hSin[c], hCos[c]) * 180) / Math.PI + 360) % 360;
{
	const SHOULDERS = GROUPS.indexOf("shoulders"), TRAPS = GROUPS.indexOf("traps");
	const LATS = GROUPS.indexOf("lats"), CHEST = GROUPS.indexOf("chest");
	const ABS = GROUPS.indexOf("abdominals"), OBLIQUES = GROUPS.indexOf("obliques");
	const isAbs = (k: number) => k === ABS || k === OBLIQUES;
	const at = (cx: number, cy: number) => (cx < 0 || cy < 0 || cx >= gw || cy >= gh ? -1 : smooth[cy * gw + cx]);

	// 1. Delts vs traps/lats, by each cell's mean hue: delts are yellow (45°
	// to 60° even in shadow), traps olive (~70°), lats lime (~80°). Value
	// cannot split them: a delt's shadow is as dark as a trap. Browner cells
	// are the tan outline, which says nothing; they and single stray cells
	// follow a 5×5 majority of the rest.
	const TL = -2; // "trap or lat", decided per region in step 2
	const OUTLINE = -3;
	const girdle = new Int8Array(gw * gh).fill(-1);
	for (let c = 0; c < gw * gh; c++) {
		if (!inFrontUpper(c) || smooth[c] < 0 || familyOf[smooth[c]] !== 0) continue;
		const hue = vCount[c] ? meanHue(c) : 0;
		girdle[c] = hue >= 63 ? TL : hue >= 44 ? SHOULDERS : OUTLINE;
	}
	for (let c = 0; c < gw * gh; c++) {
		if (girdle[c] === -1) continue;
		const cx = c % gw, cy = (c / gw) | 0;
		let d = 0, t = 0;
		for (let dy = -2; dy <= 2; dy++)
			for (let dx = -2; dx <= 2; dx++) {
				const xx = cx + dx, yy = cy + dy;
				if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
				const g = girdle[yy * gw + xx];
				if (g === SHOULDERS) d++; else if (g === TL) t++;
			}
		smooth[c] = t > d ? TL : SHOULDERS;
	}

	// 2. Traps and lats share a hue band (a shadowed lat is as olive as a
	// trap), but not a place: traps sit above the pecs, lats below the
	// armpit. Each connected trap-or-lat region goes by its centroid. A small
	// one is the yellow-green blend where a biceps fades out at the elbow, and
	// joins whatever surrounds it.
	let chestY = 0, chestN = 0;
	for (let c = 0; c < gw * gh; c++) if (inFrontUpper(c) && smooth[c] === CHEST) { chestY += (c / gw) | 0; chestN++; }
	chestY /= chestN || 1;
	const seen = new Uint8Array(gw * gh);
	for (let start = 0; start < gw * gh; start++) {
		if (seen[start] || smooth[start] !== TL) continue;
		const region = [start];
		seen[start] = 1;
		let ys = 0;
		const border = new Uint32Array(GROUPS.length);
		for (let q = 0; q < region.length; q++) {
			const c = region[q], cx = c % gw, cy = (c / gw) | 0;
			ys += cy;
			for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
				const nc = (cy + dy) * gw + cx + dx, nk = at(cx + dx, cy + dy);
				if (nk >= 0) border[nk]++;
				if (nk !== TL || seen[nc]) continue;
				seen[nc] = 1; region.push(nc);
			}
		}
		let pick = ys / region.length < chestY ? TRAPS : LATS;
		if (region.length < 100) {
			let most = 0;
			border.forEach((v, k) => { if (v > most) { most = v; pick = k; } });
		}
		for (const c of region) smooth[c] = pick;
	}

	// 3. The art outlines every muscle in a thin tan line, and tan is the
	// obliques' swatch, so the outlines of the delts, pecs and biceps read as
	// obliques: a pale streak of the wrong layer along each boundary. Pinkish
	// seams likewise read as chest along the outer arm.
	// A real muscle is a solid block; whatever of a group a morphological
	// opening erases, or leaves only as a small fragment, is outline. It
	// takes the upper-body group it borders most. Anything within GUARD cells
	// of a kept block is that muscle's own edge and is left alone, so the
	// abs' edges and seams come out exactly as before.
	const UPPER = new Set([SHOULDERS, TRAPS, LATS, CHEST, GROUPS.indexOf("biceps")]);
	const GUARD = 3;
	const peel = (member: (k: number) => boolean, r: number, minSize: number) => {
		const core = new Uint8Array(gw * gh);
		for (let cy = r; cy < gh - r; cy++)
			for (let cx = r; cx < gw / 2 - r; cx++) {
				let all = true;
				for (let dy = -r; dy <= r && all; dy++)
					for (let dx = -r; dx <= r && all; dx++) if (!member(at(cx + dx, cy + dy))) all = false;
				if (all) core[cy * gw + cx] = 1;
			}
		const opened = new Uint8Array(gw * gh);
		for (let c = 0; c < gw * gh; c++) {
			if (!core[c]) continue;
			const cx = c % gw, cy = (c / gw) | 0;
			for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) opened[(cy + dy) * gw + cx + dx] = 1;
		}
		// Keep only large opened blocks: a thick knot of outline can survive
		// the opening, but never at a muscle's size.
		const keep = new Uint8Array(gw * gh), done = new Uint8Array(gw * gh);
		for (let start = 0; start < gw * gh; start++) {
			if (done[start] || !opened[start] || !member(smooth[start])) continue;
			const region = [start];
			done[start] = 1;
			for (let q = 0; q < region.length; q++) {
				const c = region[q], cx = c % gw, cy = (c / gw) | 0;
				for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
					const nc = (cy + dy) * gw + cx + dx;
					if (!member(at(cx + dx, cy + dy)) || !opened[nc] || done[nc]) continue;
					done[nc] = 1; region.push(nc);
				}
			}
			if (region.length >= minSize) for (const c of region) keep[c] = 1;
		}
		const guard = new Uint8Array(gw * gh);
		for (let c = 0; c < gw * gh; c++) {
			if (!keep[c]) continue;
			const cx = c % gw, cy = (c / gw) | 0;
			for (let dy = -GUARD; dy <= GUARD; dy++)
				for (let dx = -GUARD; dx <= GUARD; dx++) {
					const xx = cx + dx, yy = cy + dy;
					if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) guard[yy * gw + xx] = 1;
				}
		}
		// Peel the strands from the outside in, so a wide knot fills from its
		// edges; what never touches another upper-body group stays as it was.
		const strand = (c: number) => inFrontUpper(c) && member(smooth[c]) && !guard[c];
		for (let pass = 0, changed = true; changed && pass < 12; pass++) {
			changed = false;
			const next = new Int8Array(smooth);
			for (let c = 0; c < gw * gh; c++) {
				if (!strand(c)) continue;
				const cx = c % gw, cy = (c / gw) | 0;
				const counts = new Uint8Array(GROUPS.length);
				for (let dy = -1; dy <= 1; dy++)
					for (let dx = -1; dx <= 1; dx++) {
						const k = at(cx + dx, cy + dy);
						if (UPPER.has(k) && !member(k)) counts[k]++;
					}
				let best = -1, most = 0;
				counts.forEach((v, k) => { if (v > most) { most = v; best = k; } });
				if (best >= 0) { next[c] = best; changed = true; }
			}
			smooth.set(next);
		}
	};
	peel(isAbs, 2, 400);
	peel((k: number) => k === CHEST, 1, 400);
	peel((k: number) => k === SHOULDERS, 1, 400);
}

// Islands: a painted highlight shifts a muscle's hue toward a neighbour's
// swatch (a bright red pec reads orange, i.e. abs), leaving a small patch in
// the wrong layer. Any connected patch smaller than ISLAND cells joins the
// group that surrounds it.
const ISLAND = 60;
{
	const seen = new Uint8Array(gw * gh);
	for (let start = 0; start < gw * gh; start++) {
		if (seen[start] || smooth[start] < 0) continue;
		const k = smooth[start];
		const region = [start];
		const border = new Uint32Array(GROUPS.length);
		seen[start] = 1;
		let solid = 0;
		for (let q = 0; q < region.length; q++) {
			const c = region[q], cx = c % gw, cy = (c / gw) | 0;
			if (cx > 0 && cy > 0 && cx < gw - 1 && cy < gh - 1) {
				let all = true;
				for (let dy = -1; dy <= 1 && all; dy++)
					for (let dx = -1; dx <= 1 && all; dx++) if (smooth[c + dy * gw + dx] !== k) all = false;
				if (all) solid++;
			}
			for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
				const xx = cx + dx, yy = cy + dy;
				if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
				const nc = yy * gw + xx, nk = smooth[nc];
				if (nk === k) {
					if (!seen[nc]) { seen[nc] = 1; region.push(nc); }
				} else if (nk >= 0) border[nk]++;
			}
		}
		// On the back, the brown outline drawn around delts and triceps votes
		// obliques (similar hue). Those runs are long but only a few cells thick,
		// so most of their cells touch another group: a back obliques patch
		// that is less than half solid core is outline, not muscle.
		let best = -1, most = 0;
		border.forEach((v, j) => { if (v > most) { most = v; best = j; } });
		const outline = GROUPS[k] === "obliques" && start % gw >= gw / 2 && solid < region.length / 2 && BACK_UPPER.has(best);
		if (region.length >= ISLAND && !outline) continue;
		// A small patch with no group around it sits in bare body: the chest's
		// stray specks down the white seams between the abs. It is no muscle,
		// so it leaves every layer rather than lighting up as a speck.
		for (const c of region) smooth[c] = best;
	}
}
// Holes: a near-white highlight painted on a back muscle (the triceps' sheen)
// has no saturation to vote with, leaving a grey hole in the layer. On the
// back upper body, a small unlabelled patch walled in by one group joins it.
const HOLE = 150;
{
	const seen = new Uint8Array(gw * gh);
	for (let start = 0; start < gw * gh; start++) {
		if (seen[start] || smooth[start] >= 0 || start % gw < gw / 2) continue;
		const region = [start];
		const walls = new Set<number>();
		let open = false;
		seen[start] = 1;
		for (let q = 0; q < region.length; q++) {
			const c = region[q], cx = c % gw, cy = (c / gw) | 0;
			for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
				const xx = cx + dx, yy = cy + dy;
				if (xx < gw / 2 || yy < 0 || xx >= gw || yy >= gh) { open = true; continue; }
				const nc = yy * gw + xx;
				if (smooth[nc] >= 0) walls.add(smooth[nc]);
				else if (!seen[nc]) { seen[nc] = 1; region.push(nc); }
			}
			if (region.length > HOLE) { open = true; break; }
		}
		if (!open && walls.size === 1) { const [k] = walls; if (BACK_UPPER.has(k)) for (const c of region) smooth[c] = k; }
	}
}
// The chest trails down the white seams between the abs: thin strokes of
// pec-red in the painting, connected to the pecs, so no island test catches
// them. On the front, the pecs end where the chest's rows thin out: any chest
// below the last row at least 45% as wide as its widest is seam, not
// muscle, and leaves the layer.
{
	const CHEST = GROUPS.indexOf("chest");
	const rows = new Uint32Array(gh);
	for (let c = 0; c < gw * gh; c++) if (smooth[c] === CHEST && c % gw < gw / 2) rows[(c / gw) | 0]++;
	const widest = Math.max(...rows);
	let bottom = 0;
	rows.forEach((v, y) => { if (v >= widest * 0.45) bottom = y; });
	for (let c = 0; c < gw * gh; c++)
		if (smooth[c] === CHEST && c % gw < gw / 2 && ((c / gw) | 0) > bottom + 1) smooth[c] = -1;
}
// Interior cells (all neighbours in the same group) are fully painted: the
// deep creases between muscles have almost no measurable colour, and a soft
// weight there lets the grey base show through in blotches. The soft weight
// is kept for outline cells, where muscle actually meets grey body.
const interior = new Uint8Array(gw * gh);
for (let cy = 1; cy < gh - 1; cy++) {
	for (let cx = 1; cx < gw - 1; cx++) {
		const c = cy * gw + cx, k = smooth[c];
		if (k < 0) continue;
		let all = true;
		for (let dy = -1; dy <= 1 && all; dy++)
			for (let dx = -1; dx <= 1 && all; dx++) if (smooth[c + dy * gw + dx] !== k) all = false;
		interior[c] = all ? 1 : 0;
	}
}
// The front's biceps, traps and lats are painted far darker and greyer than
// their swatches (biceps: v 0.45 against 0.5, so every highlight clips to
// flat white-blue), and the pecs a little off. On the front, every upper-body
// group is normalised to its own measured paint instead, so its mean lands
// on BLUE_S/BLUE_V like every other region.
const FRONT_REF = new Map<number, number[]>(), FRONT_PAINT = new Map<number, number[]>();
{
	const UPPER = ["biceps", "shoulders", "chest", "traps", "lats"].map((g) => GROUPS.indexOf(g));
	const mean = (k: number) => {
		let s = 0, v = 0, n = 0;
		for (let c = 0; c < gw * gh; c++)
			if (inFrontUpper(c) && smooth[c] === k && interior[c]) { s += sSum[c]; v += vSum[c]; n += vCount[c]; }
		return n ? [s / n, v / n] : null;
	};
	for (const k of UPPER) {
		const m = mean(k);
		if (m) { FRONT_PAINT.set(k, m); FRONT_REF.set(k, m); }
	}
}
// Everything else (abs, obliques, the lower arms) was normalised to its
// swatch, which sat it paler and greyer than the rest; it too gets its own
// measured interior paint, per view.
const SIDE_REF = new Map<string, number[]>(); // `${k}/${side}` → [s, v] means
{
	const acc = new Map<string, RGB>();
	for (let c = 0; c < gw * gh; c++) {
		if (smooth[c] < 0 || !interior[c] || !vCount[c]) continue;
		const key = `${smooth[c]}/${c % gw < gw / 2 ? "F" : "B"}`;
		const e = acc.get(key) ?? [0, 0, 0];
		e[0] += sSum[c]; e[1] += vSum[c]; e[2] += vCount[c];
		acc.set(key, e);
	}
	for (const [key, [s, v, n]] of acc) SIDE_REF.set(key, [s / n, v / n]);
}
const isInterior = (x: number, y: number) => interior[((y / GRID) | 0) * gw + ((x / GRID) | 0)] === 1;
// On the back, the painted outline around a muscle often lands in the
// unlabelled cell just outside it, so the outline came out grey and blue in
// alternating cells: a dashed rim. Those cells lend their paint to the group
// beside them (soft-weighted, since they are never interior).
const edge = new Int8Array(smooth);
for (let cy = 1; cy < gh - 1; cy++) {
	for (let cx = Math.ceil(gw / 2); cx < gw - 1; cx++) {
		const c = cy * gw + cx;
		if (smooth[c] >= 0) continue;
		const counts = new Uint8Array(GROUPS.length);
		let best = -1;
		for (let dy = -1; dy <= 1; dy++)
			for (let dx = -1; dx <= 1; dx++) {
				const k = smooth[c + dy * gw + dx];
				if (k >= 0 && ++counts[k] > (best >= 0 ? counts[best] : 0)) best = k;
			}
		if (BACK_UPPER.has(best)) edge[c] = best;
	}
}
const groupAt = (x: number, y: number) => edge[((y / GRID) | 0) * gw + ((x / GRID) | 0)];

// Leg tone: the swatch is a poor guide to how bright the legs are actually
// painted (hamstrings sit near v 0.44 against a 0.41 swatch, so normalising
// to it blows them out; back quads are darker than front quads), so each leg
// group is normalised to its own measured mean value and saturation, per
// view. Measured on interior cells only, where the paint is unmixed.
const QUADS_K = GROUPS.indexOf("quadriceps"), HAMS_K = GROUPS.indexOf("hamstrings");
const LEG_GROUPS = new Set(["glutes", "quadriceps", "hamstrings", "calves"].map((g) => GROUPS.indexOf(g)));
const LEG_V = BLUE_V, LEG_S = BLUE_S;
const legTone = new Map<string, { v: number; s: number }>(); // `${k}/${side}` → { v, s } means
{
	const acc = new Map<string, { n: number; v: number; s: number }>();
	for (let y = 0; y < height; y += 2) {
		for (let x = 0; x < width; x += 2) {
			const o = (y * width + x) * 4, k = groupAt(x, y);
			if (data[o + 3] < 128 || !LEG_GROUPS.has(k) || !isInterior(x, y)) continue;
			const [, s, v] = rgbToHsv(data[o], data[o + 1], data[o + 2]);
			const key = `${k}/${x < width / 2 ? "F" : "B"}`;
			const e = acc.get(key) ?? { n: 0, v: 0, s: 0 };
			e.n++; e.v += v; e.s += s;
			acc.set(key, e);
		}
	}
	for (const [key, e] of acc) legTone.set(key, { v: e.v / e.n, s: e.s / e.n });
}
// Brightness above the mean rolls off toward white instead of clipping, so a
// highlight keeps its shape rather than flattening into a pale blotch.
const shoulder = (x: number, t: number) => (x <= 1 ? t * x : t + (1 - t) * (1 - Math.exp((-(x - 1) * t) / (1 - t))));
// Saturation below the mean falls off faster than linear, so the art's pale
// sheen reads as crisp white highlight on the blue, as on Hevy's card.
const SAT_GAMMA = 1.0;
const satCurve = (x: number, t: number) => shoulder(Math.max(0.45, x < 1 ? x ** SAT_GAMMA : x), t);
// The triceps are painted with far more sheen than any other muscle, and
// deep navy creases: the curve above turns that sheen into flat white
// streaks and the creases near-black. Their own curve, tuned so the layer's
// mean saturation and brightness, its top highlights and its share of pale
// sheen land between the lats' and the delts' beside them: a low saturation
// floor (sheen stays a little blue), a value floor (no navy creases), and a
// cap after the roll-off (no clipped highlights).
const tricepsSat = (x: number, t: number) => shoulder(Math.max(0.45, x < 1 ? x ** 1.1 : x), t);
const tricepsVal = (x: number, t: number) => shoulder(Math.max(0.55, x), t) * 0.95;

// Leg edges: the interior rule is all-or-nothing per 6px cell, so along a
// muscle's rim a light seam shows in one cell and is painted over in the
// next: a dashed outline. For the legs, "how interior" is instead a field:
// each cell's share of same-group 3x3 neighbours, bilinearly interpolated
// between cell centres, so full paint fades out over a cell or two.
const sameShare = new Float32Array(gw * gh);
for (let cy = 1; cy < gh - 1; cy++) {
	for (let cx = 1; cx < gw - 1; cx++) {
		const c = cy * gw + cx, k = smooth[c];
		if (!LEG_GROUPS.has(k)) continue;
		let same = 0;
		for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (smooth[c + dy * gw + dx] === k) same++;
		sameShare[c] = same / 9;
	}
}
function legInterior(x: number, y: number, k: number) {
	const fx = Math.max(0, x / GRID - 0.5), fy = Math.max(0, y / GRID - 0.5);
	const x0 = Math.min(gw - 2, fx | 0), y0 = Math.min(gh - 2, fy | 0), tx = fx - x0, ty = fy - y0;
	const at = (cx: number, cy: number) => (smooth[cy * gw + cx] === k ? sameShare[cy * gw + cx] : 0);
	const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
	const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
	return smoothstep(0.55, 0.95, top * (1 - ty) + bottom * ty);
}

// ── Pixels, at full resolution ─────────────────────────────────────────────
// Back upper-body tone: the swatches don't match how these muscles are
// painted on the back (the triceps swatch is far darker than its paint, so
// it washed out to flat white), so each is normalised to its own median
// saturation and value there instead, measured over its interior cells.
// Its mean hue is kept too, to tell the muscle's paint from its outline.
const BACK_TONE = BACK_UPPER;
const backTone = new Map<number, RGB>();
{
	const sHist = new Map<number, Uint32Array>(), vHist = new Map<number, Uint32Array>(), hVec = new Map<number, [number, number]>();
	for (const k of BACK_TONE) { sHist.set(k, new Uint32Array(101)); vHist.set(k, new Uint32Array(101)); }
	for (let y = 0; y < height; y++) {
		for (let x = Math.ceil(width / 2); x < width; x++) {
			const k = groupAt(x, y);
			if (!BACK_TONE.has(k) || !isInterior(x, y)) continue;
			const o = (y * width + x) * 4;
			const [h, s, v] = rgbToHsv(data[o], data[o + 1], data[o + 2]);
			if (s < 0.3) continue;
			const [hc, hs] = hVec.get(k) ?? [0, 0];
			hVec.set(k, [hc + Math.cos(h * 2 * Math.PI), hs + Math.sin(h * 2 * Math.PI)]);
			sHist.get(k)![Math.round(s * 100)]++;
			vHist.get(k)![Math.round(v * 100)]++;
		}
	}
	const median = (hist: Uint32Array) => {
		const total = hist.reduce((a, b) => a + b, 0);
		for (let i = 0, acc = 0; i <= 100; i++) if ((acc += hist[i]) * 2 >= total) return i / 100;
		return 1;
	};
	for (const k of BACK_TONE) {
		const vec = hVec.get(k);
		if (!vec) continue;
		const [hc, hs] = vec;
		backTone.set(k, [median(sHist.get(k)!), median(vHist.get(k)!), (Math.atan2(hs, hc) / (2 * Math.PI) + 1) % 1]);
	}
}
// The art separates muscles of one group (biceps from brachialis, the delt
// heads) with thin white seams. Inside a front upper-body group those read
// as a pale streak through one muscle, so they are filled toward the paint
// around them, toward the group's mean paint. A pixel counts as seam when it
// is much greyer than the mean over SEAM_WINDOW px around it (wide enough that a
// seam ~15 px across does not grey its own surroundings); a wide fade, like
// the biceps' into the elbow, has grey surroundings too and is left alone.
const SEAM_WINDOW = 24;
const halfW = Math.ceil(width / 2), iw = halfW + 1;
const sInt = new Float64Array(iw * (height + 1));
for (let y = 0; y < height; y++) {
	let rs = 0;
	for (let x = 0; x < halfW; x++) {
		const o = (y * width + x) * 4;
		const s = data[o + 3] ? rgbToHsv(data[o], data[o + 1], data[o + 2])[1] : 0;
		rs += s;
		const j = (y + 1) * iw + x + 1;
		sInt[j] = sInt[j - iw] + rs;
	}
}
const localMean = (I: Float64Array, x: number, y: number) => {
	const x0 = Math.max(0, x - SEAM_WINDOW), x1 = Math.min(halfW, x + SEAM_WINDOW + 1);
	const y0 = Math.max(0, y - SEAM_WINDOW), y1 = Math.min(height, y + SEAM_WINDOW + 1);
	return (I[y1 * iw + x1] - I[y0 * iw + x1] - I[y1 * iw + x0] + I[y0 * iw + x0]) / ((x1 - x0) * (y1 - y0));
};

const base = Buffer.from(data);
const layers = GROUPS.map(() => Buffer.alloc(n * 4));
// Each pixel's own paint weight (its saturation, 0-255), whatever layer it
// lands in: what the speck pass below checks a patch against.
const paintOf = new Uint8Array(n);
for (let y = 0; y < height; y++) {
	for (let x = 0; x < width; x++) {
		const i = y * width + x, o = i * 4;
		const a = data[o + 3];
		if (!a) continue;
		const r = data[o], g = data[o + 1], b = data[o + 2];
		const [h, s0, v0] = rgbToHsv(r, g, b);
		let s = s0, v = v0;
		// How much of this pixel is paint: 0 on the grey body, 1 inside a
		// muscle, in between on the illustrator's own anti-aliased outlines.
		const k0 = groupAt(x, y);
		const sw = smoothstep(0.08, 0.3, s);
		paintOf[i] = Math.round(sw * 255);
		// The ab block is painted as one group with white seams between the
		// abs: forcing its interior opaque would paint those seams blue, so
		// the abs keep their own paint weight and the seams stay body.
		// So is the sternum between the pecs: where the gap narrows below a
		// cell's width, its cells are chest on both sides and counted interior,
		// and the white bone lit as a pale bridge joining the pecs.
		const ABS = k0 === GROUPS.indexOf("obliques") || k0 === GROUPS.indexOf("abdominals") || k0 === GROUPS.indexOf("chest");
		let w = LEG_GROUPS.has(k0) ? Math.max(sw, legInterior(x, y, k0))
			: k0 >= 0 && isInterior(x, y) && !ABS ? 1 : sw;
		// The tan halo drawn where a back muscle meets the body or another
		// muscle is far off the muscle's own hue. Half of it fell in interior
		// cells (blue) and half outside (grey), a dashed rim; it now stays out
		// of the layer entirely and reads as the base's light seam.
		const back = x >= width / 2 && backTone.get(k0);
		const hueOff = back ? Math.min(Math.abs(h - back[2]), 1 - Math.abs(h - back[2])) * 360 : 0;
		if (back && s >= 0.07 && hueOff > 35) w = 0;
		// The front triceps strip's darkest pixels (too dark to vote) and its
		// ragged ends sit in biceps or delt cells: by their own hue they are
		// triceps, and go there, not into a near-black smudge on the biceps.
		let k = x < width / 2 && y < height * UPPER_END && s >= 0.3 && h * 360 >= 122 && h * 360 <= 145 && (k0 === GROUPS.indexOf("biceps") || k0 === GROUPS.indexOf("shoulders")) ? TRICEPS : k0;
		// Likewise on the back thigh: the rim cells round the outer quad strip
		// went to the hamstrings, so the strip's own azure paint in them lit as
		// loose flecks on the hamstrings' outer edge. A clearly painted pixel
		// clearly on the quads' side of the hue cut is quads, and the reverse.
		// Rim cells only: inside a muscle, its own shading is never re-split.
		if (x >= width / 2 && s >= 0.4 && (k0 === QUADS_K || k0 === HAMS_K) && !isInterior(x, y)) {
			const deg = h * 360;
			if (deg >= 200 && deg <= QH_CUT - 4) k = QUADS_K;
			else if (deg >= QH_CUT + 4 && deg <= 280) k = HAMS_K;
		}
		const upper = x < width / 2 && y < height * UPPER_END;
		const leg = LEG_GROUPS.has(k) && legTone.get(`${k}/${x < width / 2 ? "F" : "B"}`);
		const [ls, lv] = (k >= 0 && upper && FRONT_REF.get(k)) || (k >= 0 && (SIDE_REF.get(`${k}/${x < width / 2 ? "F" : "B"}`) ?? LEGEND_HSV[k].slice(1))) || [1, 1];
		// The paint's own mean value in this region, the same reference the
		// blue uses, so the base can lift dark-painted groups (navy triceps)
		// to the same body tone as pale ones.
		const refV = leg ? leg.v : back ? back[1] : k >= 0 ? lv : 0;
		// The base loses all colour; painted pixels are lifted to the body's
		// light grey so an untrained group reads as part of the figure.
		const grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
		const paintV = refV ? shoulder(v / refV, BODY_V) : v * 0.92;
		const painted = grey + (paintV * 255 - grey) * w;
		const baseGrey = BLACK_FLOOR * 255 + painted * (1 - BLACK_FLOOR);
		for (let c = 0; c < 3; c++) base[o + c] = Math.round(baseGrey * BODY_TINT[c]);
		if (w === 0) continue;
		if (k < 0) continue;
		// Front upper body: white seams inside one group fill toward its paint.
		if (upper && FRONT_REF.has(k) && w === 1) {
			const ls = localMean(sInt, x, y);
			const fill = ls > 0.25 ? smoothstep(0.2, 0.75, (ls - s) / ls) : 0;
			const [ps, pv] = FRONT_PAINT.get(k)!;
			s += (ps - s) * fill;
			v += (Math.min(v, pv * 1.25) - v) * fill;
		}
		// The rotation: blue hue, the pixel's own saturation and shading. Value
		// is normalised to the swatch so navy and yellow land at one brightness;
		// the legs, the back upper body and the front upper body each use their
		// measured paint instead.
		// A soft-weighted pixel is the illustrator's blend of paint and the white
		// body: its own colour is paler and brighter than the paint, so coloured
		// as is, a muscle's outline came out as a light rim, a halo on the dark
		// card. Its colour moves toward the group's mean paint by its share of
		// body (1 - w); the alpha (a × w) already carries the blend.
		const unmix = (x: number) => (w < 1 ? 1 + (x - 1) * w : x);
		const [nr, ng, nb] = leg
			// Legs: value against the group's own mean; saturation too, with a
			// square root so washed-out highlights stay blue instead of going pale.
			? hsvToRgb(BLUE_HUE, satCurve(unmix(Math.sqrt(s / leg.s)), LEG_S), shoulder(unmix(v / leg.v), LEG_V))
			: back
				? k === TRICEPS
					? hsvToRgb(BLUE_HUE, tricepsSat(unmix(s / back[0]), BLUE_S), tricepsVal(unmix(v / back[1]), BLUE_V))
					: hsvToRgb(BLUE_HUE, satCurve(unmix(s / back[0]), BLUE_S), shoulder(unmix(v / back[1]), BLUE_V))
				: hsvToRgb(BLUE_HUE, satCurve(unmix(s / ls), BLUE_S), shoulder(unmix(v / lv), BLUE_V));
		const L = layers[k];
		L[o] = nr; L[o + 1] = ng; L[o + 2] = nb;
		L[o + 3] = Math.round(a * w);
	}
}

// ── Write, downscaling last ────────────────────────────────────────────────
await mkdir(OUT, { recursive: true });
const raw = { raw: { width, height, channels: 4 as const } };
// `name` at WIDTH, `name-320` at SMALL.
const sizes = (name: string): [number, string][] => [[WIDTH, `${OUT}/${name}.webp`], [SMALL, `${OUT}/${name}-${SMALL}.webp`]];
for (const [w, file] of sizes("base")) await sharp(base, raw).resize({ width: w }).webp({ quality: 82, alphaQuality: 90 }).toFile(file);
// Each layer's edge is feathered at full resolution before the downscale:
// the cut follows a 6px label grid and the painting's pale seams, so a hard
// alpha steps along outlines (the pecs) and keeps a light fringe. Blurring the
// alpha and pulling it in a little (alpha below EDGE_CUT drops out, the rest
// is rescaled) gives a smooth edge that sits just inside the seam.
const FEATHER = 3; // source px, ~0.5 px at 640
const EDGE_CUT = 0.35;
async function feather(rgba: Buffer): Promise<Buffer> {
	const alpha = Buffer.alloc(n);
	for (let i = 0; i < n; i++) alpha[i] = rgba[i * 4 + 3];
	// sharp hands a blurred one-channel image back as three channels: keep one.
	const soft = await sharp(alpha, { raw: { width, height, channels: 1 } }).blur(FEATHER).extractChannel(0).raw().toBuffer();
	// The blur spreads alpha onto pixels that held none, whose colour is
	// black: a dark rim round every layer, plain on the dark card. Those pixels
	// take the alpha-weighted mean colour of the paint around them instead.
	const premul = Buffer.alloc(n * 3);
	for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) premul[i * 3 + c] = Math.round((rgba[i * 4 + c] * alpha[i]) / 255);
	const bleed = await sharp(premul, { raw: { width, height, channels: 3 } }).blur(FEATHER).raw().toBuffer();
	// The rim itself is the art's outline: a dark line, then a white highlight
	// line that leg and interior cells force into the layer. Coloured as
	// painted, it read as a pale halo (and a dark ring) round the muscle on the
	// dark card. Within RIM px of the layer's edge, colour fades toward the mean
	// of the clearly blue solid paint nearby (no pale sheen, no dark outline
	// in that mean), fully so at the edge itself. The white line often sits a
	// little further in (round the calves' tendon, the hamstrings' ends), so
	// within PALE_RIM px a pixel is pulled in by how pale it is, too.
	const RIM = 3 * FEATHER, PALE_RIM = 6 * FEATHER;
	const good = Buffer.alloc(n), goodRgb = Buffer.alloc(n * 3);
	for (let i = 0; i < n; i++) {
		if (alpha[i] !== 255) continue;
		const [, gs, gv] = rgbToHsv(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
		if (gs < 0.4 || gv < 0.45) continue;
		good[i] = 255;
		for (let c = 0; c < 3; c++) goodRgb[i * 3 + c] = rgba[i * 4 + c];
	}
	const [depth, wide, meanW, meanRgb] = await Promise.all([
		sharp(alpha, { raw: { width, height, channels: 1 } }).blur(RIM).extractChannel(0).raw().toBuffer(),
		sharp(alpha, { raw: { width, height, channels: 1 } }).blur(PALE_RIM).extractChannel(0).raw().toBuffer(),
		sharp(good, { raw: { width, height, channels: 1 } }).blur(RIM).extractChannel(0).raw().toBuffer(),
		sharp(goodRgb, { raw: { width, height, channels: 3 } }).blur(RIM).raw().toBuffer(),
	]);
	for (let i = 0; i < n; i++) {
		const a = Math.round(255 * Math.max(0, Math.min(1, (soft[i] / 255 - EDGE_CUT) / (1 - EDGE_CUT))));
		if (!alpha[i] && soft[i]) for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.min(255, Math.round((bleed[i * 3 + c] * 255) / soft[i]));
		let t = a ? 1 - smoothstep(0.7, 0.97, depth[i] / 255) : 0;
		if (a && t < 1 && wide[i] < 254) {
			const [, ps, pv] = rgbToHsv(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
			const pale = (1 - smoothstep(0.3, 0.45, ps)) * smoothstep(0.75, 0.9, pv);
			t = Math.max(t, pale * (1 - smoothstep(0.85, 0.995, wide[i] / 255)));
		}
		if (t > 0 && meanW[i] > 4)
			for (let c = 0; c < 3; c++) rgba[i * 4 + c] += (Math.min(255, (meanRgb[i * 3 + c] * 255) / meanW[i]) - rgba[i * 4 + c]) * t;
		rgba[i * 4 + 3] = a;
	}
	return rgba;
}
// Specks: the label grid is coarse, so a cell's worth of a group's paint can
// land just past the brown seam that bounds the muscle (lats' top edge, the
// triceps' elbow end, a delt's tip): a detached fleck of blue a few pixels
// off the muscle, invisible with every layer lit, plain when one is lit
// alone. Per layer and view, any connected patch of paint smaller than
// SPECK_FRAC of that view's largest patch is dropped, with the faint paint
// around it (anything not within SPECK_REACH px of a kept patch). Real small
// pieces (the back biceps strip, a slice of outer quad) are far above it.
// Run on the feathered alpha: the feather's cut is what severs a fleck's
// thin neck to the muscle, so before it most flecks are not yet detached.
//
// A patch must also be painted: on average PAINT_MIN of its pixels' own
// saturation weight. Every muscle sits near 0.9; the outer left shin's
// hairline of calf paint, widened by the leg-interior fill into a broad
// pale strip over bare body, sat at 0.4.
const SPECK_FRAC = 0.05, SPECK_REACH = 8, PAINT_MIN = 0.5;
async function despeck(rgba: Buffer, group: string): Promise<Buffer> {
	const solid = (i: number) => rgba[i * 4 + 3] >= 64;
	const comp = new Int32Array(n).fill(-1), sizes: number[] = [], halves: boolean[] = [], cx: number[] = [], cy: number[] = [], paint: number[] = [];
	const stack = new Int32Array(n);
	for (let i = 0; i < n; i++) {
		if (comp[i] >= 0 || !solid(i)) continue;
		const id = sizes.length, half = i % width >= width / 2;
		let top = 0, size = 0, sx = 0, sy = 0, ps = 0;
		stack[top++] = i; comp[i] = id;
		while (top) {
			const j = stack[--top], x = j % width, y = (j / width) | 0;
			size++; sx += x; sy += y; ps += paintOf[j];
			for (let dy = -1; dy <= 1; dy++)
				for (let dx = -1; dx <= 1; dx++) {
					const xx = x + dx, yy = y + dy;
					if (xx < 0 || yy < 0 || xx >= width || yy >= height || (xx >= width / 2) !== half) continue;
					const m = yy * width + xx;
					if (comp[m] < 0 && solid(m)) { comp[m] = id; stack[top++] = m; }
				}
		}
		paint.push(ps / size / 255);
		sizes.push(size); halves.push(half); cx.push(sx / size); cy.push(sy / size);
	}
	const largest = [0, 0];
	sizes.forEach((s, id) => (largest[+halves[id]] = Math.max(largest[+halves[id]], s)));
	const keep = sizes.map((s, id) => s >= largest[+halves[id]] * SPECK_FRAC && paint[id] >= PAINT_MIN);
	const dropped = sizes.flatMap((s, id) => (keep[id] ? [] : [`${Math.round((s * WIDTH ** 2) / width ** 2)}@${Math.round((cx[id] * WIDTH) / width)},${Math.round((cy[id] * WIDTH) / width)}`]));
	if (!dropped.length) return rgba;
	// The kept patches, grown by SPECK_REACH: their own soft edge stays.
	const mask = Buffer.alloc(n);
	for (let i = 0; i < n; i++) if (comp[i] >= 0 && keep[comp[i]]) mask[i] = 255;
	const near = await sharp(mask, { raw: { width, height, channels: 1 } }).blur(SPECK_REACH / 2).extractChannel(0).raw().toBuffer();
	for (let i = 0; i < n; i++) if ((comp[i] >= 0 && !keep[comp[i]]) || (comp[i] < 0 && near[i] < 8)) rgba[i * 4 + 3] = 0;
	console.log(`${group}: dropped ${dropped.length} speck(s) ${dropped.slice(0, 8).join(" ")}${dropped.length > 8 ? " …" : ""}`);
	return rgba;
}
// WebP stores colour at half resolution, so each edge pixel's colour is
// averaged with its transparent neighbours'. Those are black, or, where the
// downscale left a sliver of alpha (1/255), whatever un-premultiplying
// amplified: pure red, which the encoder smeared into a pink speck on the
// rim. Before encoding, every pixel too faint to trust (alpha < 16) takes
// the colour of the paint beside it, a few rounds of growing outward.
function bleedOut(rgba: Buffer, w: number, h: number): Buffer {
	const known = new Uint8Array(w * h);
	for (let i = 0; i < w * h; i++) known[i] = rgba[i * 4 + 3] >= 16 ? 1 : 0;
	for (let round = 0; round < 3; round++) {
		const was = known.slice();
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				const i = y * w + x, o = i * 4;
				if (was[i]) continue;
				let r = 0, g = 0, b = 0, c = 0;
				for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
					const xx = x + dx, yy = y + dy;
					if (xx < 0 || yy < 0 || xx >= w || yy >= h || !was[yy * w + xx]) continue;
					const p = (yy * w + xx) * 4;
					r += rgba[p]; g += rgba[p + 1]; b += rgba[p + 2]; c++;
				}
				if (c) { rgba[o] = r / c; rgba[o + 1] = g / c; rgba[o + 2] = b / c; known[i] = 1; }
			}
	}
	return rgba;
}
for (const [k, group] of GROUPS.entries()) {
	const full = await despeck(await feather(layers[k]), group);
	for (const [w, file] of sizes(`layer-${group}`)) {
		const { data: small, info: si } = await sharp(full, raw)
			.resize({ width: w, kernel: "lanczos3" })
			.raw()
			.toBuffer({ resolveWithObject: true });
		await sharp(bleedOut(small, si.width, si.height), { raw: { width: si.width, height: si.height, channels: 4 } })
			.webp({ quality: 90, alphaQuality: 100, smartSubsample: true })
			.toFile(file);
	}
}
console.log(`Wrote ${OUT}: base + ${GROUPS.length} layers at ${WIDTH}px and ${SMALL}px.`);
