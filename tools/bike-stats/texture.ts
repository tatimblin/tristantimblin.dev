// Builds the Bay Wheels card's bike: public/bike-stats/bike.webp, from the
// product photo beside this script (lyft-ebike-tilt.webp), as it is, on its
// own white: in greyscale, its near-white backdrop lifted to pure white, so
// the card can multiply it in (light) or invert and screen it (dark) and the
// backdrop vanishes either way (BikeStats.astro). The card shows it faint,
// a texture, so it is small: 480px covers a desktop card's share at 1.5x.
//
//   bun tools/bike-stats/texture.ts [src] [out]
import sharp from "sharp";
import { fileURLToPath } from "node:url";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const [src = here("./lyft-ebike-tilt.webp"), out = here("../../public/bike-stats/bike.webp")] = process.argv.slice(2);

/** The backdrop is #f7f7f7: this lifts it (and nothing darker much) to white. */
const LIFT = 255 / 247;
const OUT_W = 480;

await sharp(src).grayscale().linear(LIFT, 0).resize({ width: OUT_W }).webp({ quality: 68 }).toFile(out);
console.log(`wrote ${out}`);
