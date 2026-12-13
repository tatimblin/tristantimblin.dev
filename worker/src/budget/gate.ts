// The daily budget around the model: a Model (core/ask.ts) that reserves
// the turn's ceiling with the Budget Durable Object (budget/do.ts) before
// the model runs, and settles what it really cost once it ends. One RPC
// before the model, one after (in the background): never one per request.
//
// It's only reached for a typed question the model would answer (the core
// answers suggestions and templates itself, before any model), so clicking
// a suggestion never touches the budget, at the cap or with the Durable
// Object down.
//
//   - Refused (the day's cap is reached): no model call. The visitor gets a
//     `limit` line, SPENT, and the suggestions.
//   - The Durable Object can't be reached, or isn't bound: fail closed, the
//     same way, with UNREACHABLE. The Console's spend limit is the backstop,
//     not the only guard, so no model call goes out uncounted.
//
// Logs one `budget` line per turn: never the question, never an IP.
//   {"event":"budget","reservedMicros":200000,"actualMicros":1712,"remainingMicros":1798288}
//   {"event":"budget","refused":true,"reservedMicros":0,"actualMicros":0,"remainingMicros":150000}
//   {"event":"budget","error":"unreachable","reservedMicros":0,"actualMicros":0}
// (the handler's log adds cid and turn to each).

import { limited, type Model } from "../core/ask";
import type { ReserveResult, SettleResult, Status } from "./ledger";
import { TURN_ESTIMATE_MICROS } from "./pricing";

/** The Budget Durable Object's RPC methods, as a stub gives them. */
export interface BudgetStub {
	reserve(id: string, estimateMicros: number): Promise<ReserveResult>;
	settle(id: string, actualMicros: number): Promise<SettleResult>;
	status(): Promise<Status>;
}

/** The BUDGET binding: one instance for the site, by name. */
export interface BudgetNamespace {
	getByName(name: string): BudgetStub;
}

export const BUDGET_INSTANCE = "global";

export const SPENT = "I've used up today's thinking budget. Try a suggestion, or come back tomorrow.";
export const UNREACHABLE = "I can't think right now. Try a suggestion, or come back in a little while.";

export interface GateOptions {
	/** The binding; missing means fail closed. */
	budget: BudgetNamespace | undefined;
	/** This turn's reservation id. */
	id: string;
	/** What the model has spent so far this turn, in micro-dollars (fed by
	 *  converse's onCost). */
	spent: () => number;
	log: (line: string) => void;
	/** Keeps the settle going after the answer's stream ends. */
	waitUntil?: (p: Promise<unknown>) => void;
	estimate?: number;
}

/** `model`, behind the daily budget. */
export function budgeted(model: Model, o: GateOptions): Model {
	const estimate = o.estimate ?? TURN_ESTIMATE_MICROS;
	const say = (fields: Record<string, unknown>) => o.log(JSON.stringify({ event: "budget", ...fields }));
	return async function* (q, t) {
		let stub: BudgetStub;
		let r: ReserveResult;
		try {
			if (!o.budget) throw new Error("no BUDGET binding");
			stub = o.budget.getByName(BUDGET_INSTANCE);
			r = await stub.reserve(o.id, estimate);
		} catch {
			say({ error: "unreachable", reservedMicros: 0, actualMicros: 0 });
			return yield* limited(t, { reason: "budget", text: UNREACHABLE });
		}
		if (!r.ok) {
			say({ refused: true, reservedMicros: 0, actualMicros: 0, remainingMicros: r.remainingMicros });
			return yield* limited(t, { reason: "budget", text: SPENT });
		}
		try {
			yield* model(q, t);
		} finally {
			// However the turn ended (done, an error, the visitor leaving).
			const actual = o.spent();
			const settled = stub
				.settle(o.id, actual)
				.then((s) => say({ reservedMicros: estimate, actualMicros: actual, remainingMicros: s.remainingMicros }))
				.catch(() => say({ error: "settle", reservedMicros: estimate, actualMicros: actual }));
			if (o.waitUntil) o.waitUntil(settled);
			else void settled;
		}
	};
}
