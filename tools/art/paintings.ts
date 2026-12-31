// /chat's paintings, from the photos of their sketchbook pages
// (src/assets/art/photos/). src/assets/art/paintings.json lists them, in the
// order they show (one a day), each with how to turn its photo upright and
// where the drawing is. For each this writes, into src/assets/art/made/
// (not kept):
//   <id>.png        the painting cut out: the photo upright, cropped, its
//                   light evened out and its paper levelled to white, the
//                   paper around the drawing transparent. Paper the drawing
//                   encloses stays, as paper; a pale wash at the edge fades
//                   the way thin paint does, keeping its own colour.
//   <id>-paper.png  its paper mask: how much of each pixel is unpainted
//                   paper (alpha), for a dark page to show through
//                   (chat.css .chat-art::after).
// Runs before every build and dev; a painting whose photo, entry and this
// script are older than what it made is left alone.
//   bun run art                          all of them
//   bun tools/art/paintings.ts <id>      one, to check a new entry's crop
// rotate is degrees clockwise (0, 90, 180, 270); crop is [x, y, w, h] in
// the upright photo's pixels, keeping out the binding, the page's edge and
// the table. body, for a drawing whose wash is too pale to tell from paper,
// is an outline ([x, y] corners, in the same pixels) just inside its edge:
// all of it is the drawing, and none of it is read as the page's paper.
// smooth rounds off the edge of a drawing with no line round it (ragged
// brush strokes, which look torn on a dark page): thin strokes past the body
// go, and the rest is one clean line. crisp is an outline, as body's, of
// what keeps its own edge.

import { mkdir, readFile, stat } from "node:fs/promises";
import sharp from "sharp";

type Outline = [number, number][];
export type Entry = { id: string; photo: string; rotate: number; crop: [number, number, number, number]; body?: Outline; smooth?: boolean; crisp?: Outline };

const DIR = "src/assets/art";
const WORK = 1200, OUT = 600;
/** Paint below this (0 paper, 1 black) is paper for the cut. */
const EDGE = 0.13;
/** How far, in work pixels, a faint wash may reach past the cut. */
const REACH = 6;
/** A wash paler than this that meets the paper around the drawing fades by how much paint it has. */
const SOLID = 0.15;
/** How solid the paint stays over a dark page, for the paper mask: 0 thins it like watercolour on dark paper, 1 keeps it as painted. */
const BODY = 0.7;
/** A smooth edge, in work pixels: strokes narrower than twice TEETH go, notches narrower than twice NOTCH fill, corners round by about ROUND. */
const TEETH = 15, NOTCH = 8, ROUND = 5;

export async function cut({ photo, rotate, crop: [x, y, w, h], body = [], smooth = false, crisp = [] }: Entry) {
	const { data: c, info } = await sharp(`${DIR}/photos/${photo}`).rotate(rotate).extract({ left: x, top: y, width: w, height: h }).resize({ width: WORK }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
	const W = info.width, H = info.height, N = W * H;

	// An outline, filled: a pixel is in it when a line to its left crosses it an odd number of times.
	const fill = (outline: Outline) => {
		const inside = new Uint8Array(N), corners = outline.map(([cx, cy]) => [((cx - x) * W) / w, ((cy - y) * H) / h]);
		corners.forEach(([ax, ay], k) => {
			const [bx, by] = corners[(k + 1) % corners.length];
			for (let j = Math.max(0, Math.ceil(Math.min(ay, by))); j < Math.min(H, Math.max(ay, by)); j++)
				for (let i = Math.max(0, Math.ceil(ax + ((j - ay) / (by - ay)) * (bx - ax))); i < W; i++) inside[j * W + i] ^= 1;
		});
		return inside;
	};
	const solid = fill(body), kept = fill(crisp);

	// The paper's light: a smooth surface per channel, fit to the pixels that look like paper.
	const terms = (i: number) => { const u = (i % W) / W - 0.5, v = Math.floor(i / W) / H - 0.5; return [1, u, v, u * u, u * v, v * v]; };
	let isPaper = (i: number) => { const r = c[3 * i], g = c[3 * i + 1], b = c[3 * i + 2]; return Math.max(r, g, b) - Math.min(r, g, b) < 30 && r + g + b > 560; };
	let fit: number[][] = [];
	for (let round = 0; round < 3; round++) {
		fit = [0, 1, 2].map((ch) => {
			const A = Array.from({ length: 6 }, () => new Float64Array(7));
			for (let i = 0; i < N; i += 3) if (!solid[i] && isPaper(i)) { const t = terms(i); for (let p = 0; p < 6; p++) { for (let q = 0; q < 6; q++) A[p][q] += t[p] * t[q]; A[p][6] += t[p] * c[3 * i + ch]; } }
			for (let p = 0; p < 6; p++) { const piv = A[p][p]; for (let q = p; q < 7; q++) A[p][q] /= piv; for (let r = 0; r < 6; r++) if (r !== p) { const f = A[r][p]; for (let q = p; q < 7; q++) A[r][q] -= f * A[p][q]; } }
			return A.map((row) => row[6]);
		});
		const n0 = (i: number, ch: number) => c[3 * i + ch] / fit[ch].reduce((s, k, j) => s + k * terms(i)[j], 0);
		isPaper = (i) => n0(i, 0) > 0.93 && n0(i, 1) > 0.93 && n0(i, 2) > 0.93;
	}
	const n = new Float32Array(3 * N), paint = new Float32Array(N);
	for (let i = 0; i < N; i++) {
		const t = terms(i);
		for (let ch = 0; ch < 3; ch++) n[3 * i + ch] = Math.min(1, c[3 * i + ch] / fit[ch].reduce((s, k, j) => s + k * t[j], 0));
		paint[i] = Math.max(1 - n[3 * i], 1 - n[3 * i + 1], 1 - n[3 * i + 2]);
	}

	// Outside: paper reachable from the crop's border without crossing paint.
	const outside = new Uint8Array(N), queue = new Int32Array(N);
	let head = 0, tail = 0;
	const push = (i: number) => { if (!outside[i] && !solid[i] && paint[i] < EDGE) { outside[i] = 1; queue[tail++] = i; } };
	for (let i = 0; i < W; i++) { push(i); push(N - W + i); }
	for (let j = 0; j < H; j++) { push(j * W); push(j * W + W - 1); }
	while (head < tail) { const i = queue[head++], px = i % W; if (px > 0) push(i - 1); if (px < W - 1) push(i + 1); if (i >= W) push(i - W); if (i < N - W) push(i + W); }

	// The drawing: what's left, less specks (paper grain, a stray mark).
	const comp = new Int32Array(N).fill(-1), sizes: number[] = [];
	for (let s = 0; s < N; s++) if (!outside[s] && comp[s] < 0) {
		const id = sizes.length; let size = 0; head = tail = 0; queue[tail++] = s; comp[s] = id;
		while (head < tail) { const i = queue[head++]; size++; const px = i % W;
			for (const j of [px > 0 ? i - 1 : -1, px < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < N && !outside[j] && comp[j] < 0) { comp[j] = id; queue[tail++] = j; } }
		sizes.push(size);
	}
	const keep = sizes.map((s) => s >= N * 0.001);

	// Alpha: the drawing solid; just outside it, faint paint fades by how much paint there is.
	const dist = new Uint8Array(N).fill(255);
	head = tail = 0;
	for (let i = 0; i < N; i++) if (comp[i] >= 0 && keep[comp[i]]) { dist[i] = 0; queue[tail++] = i; }
	while (head < tail) { const i = queue[head++], px = i % W, d = dist[i] + 1; if (d > REACH) continue;
		for (const j of [px > 0 ? i - 1 : -1, px < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < N && dist[j] > d) { dist[j] = d; queue[tail++] = j; } }
	// Pale washes that meet the paper around the drawing (not paper the ink encloses).
	const wash = new Uint8Array(N);
	head = tail = 0;
	const near = (i: number) => { const px = i % W; return (px > 0 && dist[i - 1] > 0) || (px < W - 1 && dist[i + 1] > 0) || (i >= W && dist[i - W] > 0) || (i < N - W && dist[i + W] > 0); };
	for (let i = 0; i < N; i++) if (dist[i] === 0 && !solid[i] && paint[i] < SOLID && near(i)) { wash[i] = 1; queue[tail++] = i; }
	while (head < tail) { const i = queue[head++], px = i % W;
		for (const j of [px > 0 ? i - 1 : -1, px < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < N && !wash[j] && !solid[j] && dist[j] === 0 && paint[j] < SOLID) { wash[j] = 1; queue[tail++] = j; } }
	// The smooth edge: the drawing opened (strokes off), closed (notches filled), then blurred and cut again at half, which rounds it; crisp parts only antialiased.
	/** Every pixel within r of the mask. */
	const grow = (mask: Uint8Array, r: number) => {
		const across = new Uint8Array(N).fill(r + 1), grown = new Uint8Array(N);
		for (const step of [1, -1]) for (let k = 0, run = 0; k < N; k++) {
			const i = step > 0 ? k : N - 1 - k;
			if (k % W === 0) run = r + 1;
			run = mask[i] ? 0 : Math.min(r + 1, run + 1);
			across[i] = Math.min(across[i], run);
		}
		for (let i = 0; i < N; i++) for (let d = -r; d <= r && !grown[i]; d++) { const j = i + d * W; if (j >= 0 && j < N && across[j] ** 2 + d * d <= r * r) grown[i] = 1; }
		return grown;
	};
	/** Every pixel further than r from what's not the mask. */
	const shrink = (mask: Uint8Array, r: number) => grow(mask.map((m) => 1 - m), r).map((g) => 1 - g);
	/** The mask with its outline rounded, antialiased. */
	const rounded = (mask: Uint8Array, by: number) => {
		const reach = Math.ceil(3 * by), weights = Array.from({ length: 2 * reach + 1 }, (_, k) => Math.exp(-((k - reach) ** 2) / (2 * by * by))), sum = weights.reduce((p, q) => p + q);
		const pass = (from: ArrayLike<number>, step: number) => Float32Array.from({ length: N }, (_, i) => { let v = 0; for (let k = -reach; k <= reach; k++) { const j = i + k * step; if (j >= 0 && j < N && (step > 1 || Math.floor(j / W) === Math.floor(i / W))) v += from[j] * weights[k + reach]; } return v / sum; });
		return pass(pass(mask, 1), W).map((v) => Math.min(1, Math.max(0, (v - 0.5) * by * 2.2 + 0.5)));
	};
	let edge: Float32Array | undefined;
	if (smooth) {
		const drawn = Uint8Array.from(dist, (d, i) => (d === 0 && i >= W && i < N - W && i % W && (i + 1) % W ? 1 : 0)); // the crop's border is an edge too
		const whole = grow(shrink(drawn, TEETH), TEETH).map((o, i) => (o || solid[i] ? 1 : 0));
		const outline = rounded(shrink(grow(whole, NOTCH), NOTCH), ROUND), own = rounded(drawn.map((d, i) => d & kept[i]), 1.5);
		edge = outline.map((o, i) => Math.max(o, own[i]));
	}
	const ramp = (p: number, lo: number, hi: number) => Math.min(1, Math.max(0, (p - lo) / (hi - lo)));
	const out = Buffer.alloc(4 * N), paper = Buffer.alloc(4 * N);
	for (let i = 0; i < N; i++) {
		const a = edge ? edge[i] : dist[i] === 0
			? (wash[i] ? ramp(paint[i], 0.03, SOLID) : 1)
			: dist[i] <= REACH ? ramp(paint[i], 0.03, EDGE) * (1 - dist[i] / (REACH + 1)) : 0;
		for (let ch = 0; ch < 3; ch++) {
			const v = n[3 * i + ch];
			// Under a fading edge, unmix the paper so the wash keeps its colour, not a white fringe.
			out[4 * i + ch] = Math.round(255 * (!edge && a > 0 && a < 1 ? Math.max(0, Math.min(1, (v - (1 - a)) / a)) : v));
		}
		out[4 * i + 3] = Math.round(255 * a);
		const left = Math.max(1 - out[4 * i] / 255, 1 - out[4 * i + 1] / 255, 1 - out[4 * i + 2] / 255);
		paper[4 * i + 3] = Math.round(255 * a * (1 - left ** (1 - 0.85 * BODY)));
	}
	// Both cropped to the drawing, the same box.
	let [l, t, r, b] = [W, H, 0, 0];
	for (let i = 0; i < N; i++) if (out[4 * i + 3]) { const px = i % W, py = (i - px) / W; l = Math.min(l, px); r = Math.max(r, px); t = Math.min(t, py); b = Math.max(b, py); }
	const box = { left: l, top: t, width: r - l + 1, height: b - t + 1 };
	const make = async (buf: Buffer) => sharp(await sharp(buf, { raw: { width: W, height: H, channels: 4 } }).extract(box).png().toBuffer()).resize({ width: OUT }).png({ compressionLevel: 9 });
	return { painting: await make(out), paper: await make(paper) };
}

const mtime = (f: string) => stat(f).then((s) => s.mtimeMs, () => 0);

if (import.meta.main) {
	const entries: Entry[] = JSON.parse(await readFile(`${DIR}/paintings.json`, "utf8"));
	const only = process.argv[2];
	await mkdir(`${DIR}/made`, { recursive: true });
	const since = Math.max(await mtime(`${DIR}/paintings.json`), await mtime(new URL(import.meta.url).pathname));
	for (const e of entries.filter((e) => !only || e.id === only)) {
		const made = `${DIR}/made/${e.id}`;
		if (!only && (await mtime(`${made}-paper.png`)) > Math.max(since, await mtime(`${DIR}/photos/${e.photo}`))) continue;
		const { painting, paper } = await cut(e);
		await painting.toFile(`${made}.png`);
		await paper.toFile(`${made}-paper.png`);
		console.log(`art: ${e.id}`);
	}
}
