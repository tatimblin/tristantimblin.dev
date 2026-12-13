// The AMC A-List history. No collect: Cinemoo refuses Cloudflare's IPs, so
// the homelab runner writes D1 over the REST API (tools/amc/*.mjs, amc.yml)
// and the snapshot is built from D1 on request (src/index.ts).

import type { Source } from "../source";
import { snapshot } from "./read";
import { filmCounts, filmShowings, recentFilms } from "./tools";

export const amc: Source = {
	name: "amc",
	snapshot: (db) => snapshot(db),
	tools: {
		recent: (db, i) => recentFilms(db, i),
		counts: (db, i) => filmCounts(db, i),
		film: (db, i) => filmShowings(db, i),
	},
};
