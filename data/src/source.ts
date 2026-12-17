// A data source: one job and the tools that read what it writes. Each lives
// in its own folder (src/music/, src/hevy/, ...) and is listed once in
// src/sources.ts; index.ts derives the schedule, routes and RPC from the list.

import type { DB } from "./db";

export interface Env {
	DB: DB;
	[secretOrVar: string]: unknown;
}

/** A tool's input: query parameters (strings) over GET, JSON over RPC. A
 *  tool checks and coerces its own input and throws BadInput when it's wrong. */
export type Input = Record<string, unknown>;

export class BadInput extends Error {}

/** What every tool is given besides its input: the clock, in seconds, read
 *  once per call. A source that needs more (music's scrobbler) extends it in
 *  its own index.ts. */
export interface Ctx {
	now: number;
}

/** When a source's job runs, on Pacific clock time (America/Los_Angeles, so
 *  it follows daylight saving): at `at` ("HH:MM"), or from `at` through
 *  `until` every `every` minutes; on `days` (0 Sunday … 6 Saturday), else
 *  daily. One cron fires every TICK minutes and runs what's due
 *  (index.ts), so every time sits on that grid, and no two runs share a
 *  tick: each invocation runs one source, with the free plan's 50
 *  outside requests and 10 ms of CPU to itself (index.test.ts holds both). */
export interface Run {
	at: string;
	until?: string;
	every?: number;
	days?: number[];
	/** A lighter job `collect` takes by name (hevy's "recent"). */
	job?: string;
	/** false: don't rebuild the snapshot after it (the site's nightly reads the morning's). */
	snapshot?: false;
}

export interface Source {
	/** The URL segment, the runs table's `source` and the snapshot's key. */
	name: string;
	/** When `collect` runs. */
	runs: Run[];
	/** Fetches from the outside world and writes D1. Returns rows written.
	 *  `job` is the run's, when it names one. */
	collect(env: Env, now: number, job?: string): Promise<{ rows: number; note?: string }>;
	/** The widget data the site builds from, read from D1: JSON, which the
	 *  nightly formats into its file (tools/data/lib.ts PULLS). Public:
	 *  aggregates only, nothing the site doesn't already publish. A string is
	 *  a file that isn't JSON (bike's CSV), stored and served as is, as
	 *  `snapshotType`. */
	snapshot?(db: DB, now: number): Promise<unknown>;
	/** The content type of a snapshot that isn't JSON. */
	snapshotType?: string;
	/** A push from the outside world (POST /v1/<name>/webhook): checks its
	 *  own auth (false: 401), then returns the work to finish after the 200,
	 *  which the caller hands to waitUntil. */
	webhook?(env: Env, req: Request, now: number): Promise<false | (() => Promise<void>)>;
	/** Narrow, capped reads for the chat and MCP. Public too. `env` is for
	 *  tools that read another Worker (music's day of plays). */
	tools: Record<string, (db: DB, input: Input, ctx: Ctx, env: Env) => Promise<unknown>>;
}

/** A whole-number input (a string over GET). Missing or "" is `dflt`; below
 *  `min` or not whole is BadInput; above `max` is clamped, since asking for
 *  too many is still a fair question. */
export function wholeNumber(input: unknown, name: string, { min = 1, max, dflt }: { min?: number; max: number; dflt: number }) {
	const v = input === undefined || input === "" ? dflt : Number(input);
	if (!Number.isInteger(v) || v < min) throw new BadInput(`${name} is a whole number from ${min} to ${max}`);
	return Math.min(v, max);
}

/** One of `values`. Missing or "" is `dflt`. */
export function enumOf<T extends string>(input: unknown, name: string, values: readonly T[], dflt: T): T {
	const v = input === undefined || input === "" ? dflt : input;
	if (!values.includes(v as T)) throw new BadInput(`${name} is ${values.map((x) => `"${x}"`).join(", ").replace(/, ([^,]*)$/, " or $1")}`);
	return v as T;
}

/** A secret or var the job can't run without, checked before anything is spent. */
export function requireSecret(env: Env, name: string): string {
	if (!env[name]) throw new Error(`${name} is not set.`);
	return String(env[name]);
}
