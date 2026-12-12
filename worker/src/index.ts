// The /ask Worker. The bike log is bundled from src/data/bike-stats.csv when
// the Worker is built, so it is as fresh as the last deploy; the Spotify feed
// is read live. Routes and the event stream: src/handler.ts.

import csv from "../../src/data/bike-stats.csv";
import { handle, sources, type Env } from "./handler";

export default {
	fetch: (req: Request, env: Env) => handle(req, env, sources(env, csv)),
};
