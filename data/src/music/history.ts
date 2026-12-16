// The music history tools: `wrapped`, `stats`, `moments` and `history`, thin
// pass-throughs to the scrobbler's RPC of the same names. The scrobbler
// holds every play and answers from SQL; this checks the input on the way in
// and the answer on the way out (@whois/domain/music, the contract's
// shapes), with a 4s timeout. Its answers keep the contract's snake_case
// keys, unlike the rollup tools: one shape from the scrobbler to /ask.
//
// Inputs come as JSON over RPC or as strings over GET, so each is coerced
// first: a period is { year } / { month } / { from, to } / "all", or the
// string "2025", "2025-03", "2025-01-01..2025-03-31" or "all"; kinds is an
// array or "streaks,obsession". A scrobbler without the method (deployed
// before it) answers "no tool music.<name>", as an unknown tool does.

import { History, HistoryQuery, Moments, MomentsQuery, StatsQuery, StatsResult, Wrapped } from "@whois/domain/music";
import { localDate } from "@whois/domain/time";
import type { z } from "zod";
import { BadInput } from "../source";
import type { Ctx } from "./tools";

/** How long the scrobbler has to answer. */
export const HISTORY_TIMEOUT_MS = 4000;

export type HistoryTool = "wrapped" | "stats" | "moments" | "history";

/** The scrobbler's history RPC, as the contract has it. Optional: an older
 *  scrobbler hasn't got them. */
export interface HistoryRpc {
	wrapped?(year: number): Promise<unknown>;
	stats?(q: StatsQuery): Promise<unknown>;
	moments?(q: MomentsQuery): Promise<unknown>;
	history?(q: HistoryQuery): Promise<unknown>;
}

/** A whole number as given (a string over GET), or undefined when absent. */
const num = (v: unknown) => (v === undefined || v === "" ? undefined : typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) : v);
const str = (v: unknown) => (v === undefined || v === "" ? undefined : v);

/** A period as GET writes it, into the contract's shape; anything else as given. */
export function periodOf(v: unknown): unknown {
	if (typeof v !== "string") return v;
	if (v === "all") return "all";
	if (/^\d{4}$/.test(v)) return { year: Number(v) };
	if (/^\d{4}-\d{2}$/.test(v)) return { month: v };
	const range = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(v);
	if (range) return { from: range[1], to: range[2] };
	return v;
}

/** The input through its schema, or BadInput naming the first problem. */
function check<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
	const r = schema.safeParse(input);
	if (r.success) return r.data;
	const issue = r.error.issues[0]!;
	throw new BadInput(issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message);
}

/** The RPC's errors as this Worker's: a method the scrobbler hasn't got is
 *  "no tool"; its TypeError (bad input, the contract's) a BadInput. */
async function invoke<S extends z.ZodType>(ctx: Ctx, tool: HistoryTool, arg: unknown, out: S): Promise<z.output<S>> {
	const s = ctx.scrobbler as (HistoryRpc & object) | null;
	if (!s) throw new Error("SCROBBLER is not bound.");
	// Called as s[tool](arg), never taken off the binding and .call()ed: on a
	// service binding's stub every property is remote, `.call` included, so
	// method.call(s, arg) asks the scrobbler for a method "call".
	const rpc = s as unknown as Record<HistoryTool, ((a: unknown) => Promise<unknown>) | undefined>;
	if (typeof rpc[tool] !== "function") throw new BadInput(`no tool music.${tool}`);
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		const raw = await Promise.race([
			rpc[tool]!(arg),
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error(`scrobbler ${tool} timed out`)), HISTORY_TIMEOUT_MS);
			}),
		]);
		return out.parse(raw);
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		// What a service binding throws for a method the entrypoint lacks.
		if (/does not (implement|have)|is not a function|no such method/i.test(msg)) throw new BadInput(`no tool music.${tool}`);
		if (e instanceof TypeError) throw new BadInput(msg);
		throw e;
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

/** wrapped({ year }): the year's totals and top fives; this year by default. */
export async function musicWrapped(input: { year?: unknown }, ctx: Ctx) {
	const { year } = check(MomentsQuery.pick({ year: true }), { year: num(input.year) ?? Number(localDate(new Date(ctx.now * 1000)).slice(0, 4)) });
	return invoke(ctx, "wrapped", year, Wrapped);
}

/** stats(q): one structured question (StatsQuery). */
export async function musicStats(input: Record<string, unknown>, ctx: Ctx) {
	const q = check(StatsQuery, {
		metric: str(input.metric),
		kind: str(input.kind),
		period: periodOf(str(input.period) ?? "all"),
		...(str(input.artist) !== undefined ? { artist: input.artist } : {}),
		...(str(input.track) !== undefined ? { track: input.track } : {}),
		...(num(input.limit) !== undefined ? { limit: num(input.limit) } : {}),
	});
	return invoke(ctx, "stats", q, StatsResult);
}

/** moments(q): the year's discoveries, streaks, obsession, comebacks and late nights. */
export async function musicMoments(input: { year?: unknown; kinds?: unknown; limit?: unknown }, ctx: Ctx) {
	const kinds = typeof input.kinds === "string" ? (input.kinds ? input.kinds.split(",").map((k) => k.trim()) : undefined) : input.kinds;
	const q = check(MomentsQuery, {
		...(num(input.year) !== undefined ? { year: num(input.year) } : {}),
		...(kinds !== undefined ? { kinds } : {}),
		...(num(input.limit) !== undefined ? { limit: num(input.limit) } : {}),
	});
	return invoke(ctx, "moments", q, Moments);
}

/** history(q): a track's plays all time and its artist's rank this year. */
export async function musicHistory(input: { track_id?: unknown; track?: unknown; artist?: unknown; year?: unknown }, ctx: Ctx) {
	const q = check(HistoryQuery, {
		...(str(input.track_id) !== undefined ? { track_id: input.track_id } : {}),
		...(str(input.track) !== undefined ? { track: input.track } : {}),
		artist: input.artist,
		...(num(input.year) !== undefined ? { year: num(input.year) } : {}),
	});
	return invoke(ctx, "history", q, History);
}
