// The daily budget's Durable Object: one instance for the whole site
// (BUDGET.getByName("global")), SQLite-backed (wrangler.jsonc migration
// "v1", new_sqlite_classes). The bookkeeping is budget/ledger.ts; this file
// only gives it SQL tables and exposes it over RPC. The cap is
// DAILY_BUDGET_USD, read on every call, so a changed var takes effect at
// the next deploy without touching storage.
//
// One global instance is the point here, not a bottleneck: it sees at most
// two short calls per typed question (reserve, settle), and only typed
// questions that reach the model, which ASK_LIMIT already caps per visitor.
//
// Its tables: budget/sql-store.ts.

import { DurableObject } from "cloudflare:workers";
import { Ledger, type ReserveResult, type SettleResult, type Status, type Store } from "./ledger";
import { migrate, sqlStore } from "./sql-store";
import { capMicros } from "./pricing";

export interface BudgetEnv {
	DAILY_BUDGET_USD?: string;
}

export class Budget extends DurableObject<BudgetEnv> {
	private store: Store;

	constructor(ctx: DurableObjectState, env: BudgetEnv) {
		super(ctx, env);
		const sql = ctx.storage.sql;
		ctx.blockConcurrencyWhile(async () => migrate(sql));
		this.store = sqlStore(sql);
	}

	private ledger() {
		return new Ledger(this.store, capMicros(this.env.DAILY_BUDGET_USD));
	}

	/** Holds `estimateMicros` for a turn about to call the model. */
	async reserve(id: string, estimateMicros: number): Promise<ReserveResult> {
		return this.ledger().reserve(id, estimateMicros);
	}

	/** Replaces the reservation with what the turn cost. */
	async settle(id: string, actualMicros: number): Promise<SettleResult> {
		return this.ledger().settle(id, actualMicros);
	}

	/** Today's cap, spend and open reservations. */
	async status(): Promise<Status> {
		return this.ledger().status();
	}
}
