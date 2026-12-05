// Builds the Bay Wheels card's bike: public/bike-stats/bike-{light,dark}.webp,
// from the product render beside this script (lyft-ebike-sideview.png).
//
// The render, trimmed to the bike, in greyscale (its luminance), but for the
// fender's brand gradient, re-inked in the card's one violet (each theme's
// --baywheels: light #6f63c9, dark #958be0, the dark one lifted 14% less so
// it does not glow): a pixel's saturation decides how much of the violet it
// takes (smoothstep 0.12–0.42), its lightness how deep. The render's soft
// floor shadow, under the tyres, is cut off with a 5px fade. It faces left,
// as rendered, so the wordmarks read the right way. The card shows it faint
// (BikeStats.astro), at 1.35× the card's width: 420px covers a desktop
// card's at 1.5x, which is plenty at 12–15% opacity.
//
//   node tools/bike-stats/showroom.mjs [src.png] [outDir]
import sharp from "sharp";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const [src = here("./lyft-ebike-sideview.png"), outDir = here("../../public/bike-stats")] = process.argv.slice(2);

/** Worked at this width; the floor shadow starts at FLOOR px down. */
const WORK_W = 1000;
const FLOOR = 566;
const FADE = 5;
const OUT_W = 420;
const THEMES = [
	["light", [111, 99, 201], 1],
	["dark", [149, 139, 224], 0.86],
];

const trimmed = await sharp(src).trim({ threshold: 1 }).toBuffer();
const { data, info } = await sharp(trimmed).resize({ width: WORK_W }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: W, height: H } = info;
const height = FLOOR + FADE + 1;

for (const [theme, violet, lift] of THEMES) {
	const out = Buffer.from(data);
	// The floor shadow: faded out over FADE rows, gone below.
	for (let y = FLOOR; y < H; y++) {
		const k = y > FLOOR + FADE ? 0 : (FLOOR + FADE - y) / FADE;
		for (let x = 0; x < W; x++) out[(y * W + x) * 4 + 3] = Math.round(data[(y * W + x) * 4 + 3] * k);
	}
	const lv = 0.299 * violet[0] + 0.587 * violet[1] + 0.114 * violet[2];
	for (let i = 0; i < out.length; i += 4) {
		const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
		const mx = Math.max(r, g, b);
		const s = mx ? (mx - Math.min(r, g, b)) / mx : 0;
		const L = 0.299 * r + 0.587 * g + 0.114 * b;
		const t = Math.min(1, Math.max(0, (s - 0.12) / 0.3));
		const w = t * t * (3 - 2 * t);
		for (let c = 0; c < 3; c++) {
			const v = Math.min(255, violet[c] * (L / lv) ** 0.6);
			out[i + c] = Math.round(((1 - w) * L + w * v) * lift);
		}
	}
	const file = `${outDir}/bike-${theme}.webp`;
	await sharp(out, { raw: info })
		.extract({ left: 0, top: 0, width: W, height })
		.resize({ width: OUT_W })
		.webp({ quality: 70, alphaQuality: 60 })
		.toFile(file);
	console.log(`wrote ${file}`);
}
