// Readies /chat's paintings (src/assets/art/*.png, each cut out of a photo
// of its sketchbook page) into src/assets/art/made/, which is not kept:
//   <id>.png        the painting with its paper levelled to white, so
//                   multiply on a light page matches the page;
//   <id>-paper.png  its paper mask: how much of each pixel is unpainted
//                   paper (alpha), for a dark page to show through
//                   (chat.css .chat-art::after).
// Runs before every build and dev, always from the originals.
//   bun run art:paper

import { mkdir, readdir } from "node:fs/promises";
import sharp from "sharp";

const DIR = "src/assets/art";
const OUT = `${DIR}/made`;
/** How solid the paint stays over the page: 0 thins it like watercolour on dark paper, 1 keeps it as painted. */
const BODY = 0.7;
const GAMMA = 1 - 0.85 * BODY;

await mkdir(OUT, { recursive: true });
for (const name of (await readdir(DIR)).filter((f) => f.endsWith(".png"))) {
	const { data, info } = await sharp(`${DIR}/${name}`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	// The paper: the mean of the brightest 3% of opaque pixels.
	const lit: [number, number][] = [];
	for (let k = 0; k < data.length; k += 4) if (data[k + 3] === 255) lit.push([data[k] + data[k + 1] + data[k + 2], k]);
	lit.sort((p, q) => q[0] - p[0]);
	const top = lit.slice(0, Math.max(50, Math.floor(lit.length * 0.03)));
	const paper = [0, 1, 2].map((i) => top.reduce((s, [, k]) => s + data[k + i], 0) / top.length);
	const levelled = Buffer.from(data), mask = Buffer.alloc(data.length);
	for (let k = 0; k < data.length; k += 4) {
		const n = [0, 1, 2].map((i) => Math.min(1, data[k + i] / paper[i]));
		n.forEach((v, i) => (levelled[k + i] = Math.round(v * 255)));
		// Paint is how far the pixel is from white; body bends it toward solid.
		const paint = Math.max(...n.map((v) => 1 - v));
		mask[k + 3] = Math.round((1 - paint ** GAMMA) * data[k + 3]);
	}
	const raw = { raw: { width: info.width, height: info.height, channels: 4 as const } };
	const id = name.slice(0, -".png".length);
	await sharp(levelled, raw).png().toFile(`${OUT}/${id}.png`);
	await sharp(mask, raw).png().toFile(`${OUT}/${id}-paper.png`);
}
