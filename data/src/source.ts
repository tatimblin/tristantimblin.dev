// A data source: one job and the tools that read what it writes. Each lives
// in its own folder (src/music/, src/hevy/, ...) and is listed once in
// src/sources.ts; index.ts derives the crons, routes and RPC from the list.

import type { DB } from "./db";

export interface Env {
	DB: DB;
	[secretOrVar: string]: unknown;
}

/** A tool's input: query parameters (strings) over GET, JSON over RPC. A
 *  tool checks and coerces its own input and throws BadInput when it's wrong. */
export type Input = Record<string, unknown>;

export class BadInput extends Error {}

export interface Source {
	/** The URL segment, the runs table's `source` and the snapshot's key. */
	name: string;
	/** The cron in wrangler.jsonc that runs `collect`. */
	cron?: string;
	/** Fetches from the outside world and writes D1. Returns rows written. */
	collect?(env: Env, now: number): Promise<{ rows: number; note?: string }>;
	/** The widget JSON the site builds from, read from D1. Public: aggregates
	 *  only, nothing the site doesn't already publish. A string is the file
	 *  itself (bike's CSV), stored and served as is, as `snapshotType`. */
	snapshot?(db: DB, now: number): Promise<unknown>;
	/** The snapshot's content type, for one that isn't JSON. */
	snapshotType?: string;
	/** Narrow, capped reads for the chat and MCP. Public too. `env` is for
	 *  tools that read another Worker (music's day of plays). */
	tools: Record<string, (db: DB, input: Input, env: Env) => Promise<unknown>>;
}
