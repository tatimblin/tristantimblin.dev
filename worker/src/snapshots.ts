// The datasets' copies bundled into the Worker at its deploy, by name: what
// src/load.ts falls back to when the site's published copy can't be read.
// A new dataset adds a line here (src/snapshots.test.ts checks every one the
// registry lists has one). wrangler.jsonc's Text rule bundles .csv as text;
// a .json import arrives parsed, so stringify it back.

import bikeStats from "../../src/data/bike-stats.csv";
import posts from "../../src/data/posts.json";

export const SNAPSHOTS: Record<string, string> = {
	"bike-stats.csv": bikeStats,
	"posts.json": JSON.stringify(posts),
};
