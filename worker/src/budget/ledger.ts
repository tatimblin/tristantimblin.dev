// The daily budget's bookkeeping, apart from the Durable Object that keeps
// it (budget/do.ts), so it can be tested without a Workers runtime. The
// Durable Object gives it a SQLite store; tests give it memoryStore().
//
// A turn RESERVES its ceiling (pricing.ts TURN_ESTIMATE_MICROS) before the
// model runs, and SETTLES with what it really cost once it ends. A reserve
// is refused when today's spend, plus every open reservation for today,
// plus this one, would pass the cap. So with every turn at or under its
// estimate the day's spend never passes the cap, however many turns run at
// once; a turn that costs more than its estimate can overshoot by the
// difference, and only the turns already in flight can.
//
// A reservation that never settles (the isolate died, the settle call was
// lost) EXPIRES after RESERVATION_TTL_MS, and is charged in full to the day
// it was made for: unknown spend counts as the worst case. Expiry happens
// on the next call of any kind, so no alarm is needed.
//
// The day is the UTC day. A new day starts at 0 spent; earlier days are
// kept (for reading) for KEEP_DAYS, then pruned. A turn reserved before
// midnight and settled after it is charged to the day it was reserved for.
//
// Every method is synchronous and touches only the store, so in the
// Durable Object each call runs whole, with no other call between its
// reads and its writes (and its writes commit together).

import { utcDay } from "./pricing";

/** Long past the turn's 20s deadline (ai/converse.ts DEADLINE_MS). */
export const RESERVATION_TTL_MS = 2 * 60 * 1000;
export const KEEP_DAYS = 35;

export interface Reservation {
	id: string;
	/** The UTC day it was made for. */
	day: string;
	micros: number;
	expiresAt: number;
}

/** Where the ledger keeps its rows: SQLite in the Durable Object. */
export interface Store {
	spent(day: string): number;
	addSpent(day: string, micros: number): void;
	get(id: string): Reservation | null;
	put(r: Reservation): void;
	remove(id: string): void;
	all(): Reservation[];
	/** Drops days before `day`. */
	prune(day: string): void;
}

export interface ReserveResult {
	ok: boolean;
	/** The reservation's id: settle with it. */
	id: string;
	/** Today's cap less spend and open reservations, this one included. */
	remainingMicros: number;
}

export interface SettleResult {
	/** False when it had already settled or expired (and been charged). */
	settled: boolean;
	remainingMicros: number;
}

export interface Status {
	day: string;
	capMicros: number;
	spentMicros: number;
	reservedMicros: number;
	remainingMicros: number;
}

const int = (v: number) => (Number.isFinite(v) && v > 0 ? Math.ceil(v) : 0);

export class Ledger {
	constructor(
		private store: Store,
		private cap: number,
		private now: () => number = Date.now,
		private ttlMs = RESERVATION_TTL_MS,
	) {}

	/** Charges expired reservations and prunes old days. */
	private tidy(now: number) {
		for (const r of this.store.all())
			if (r.expiresAt <= now) {
				this.store.addSpent(r.day, r.micros);
				this.store.remove(r.id);
			}
		this.store.prune(utcDay(now - KEEP_DAYS * 86_400_000));
	}

	private remaining(day: string) {
		const reserved = this.store
			.all()
			.filter((r) => r.day === day)
			.reduce((s, r) => s + r.micros, 0);
		return { reserved, remaining: this.cap - this.store.spent(day) - reserved };
	}

	/** Holds `estimate` for a turn about to run, if today's budget has room.
	 *  Calling again with the same id doesn't reserve twice. */
	reserve(id: string, estimate: number): ReserveResult {
		const now = this.now();
		this.tidy(now);
		const day = utcDay(now);
		if (this.store.get(id)) return { ok: true, id, remainingMicros: this.remaining(day).remaining };
		const micros = int(estimate);
		const { remaining } = this.remaining(day);
		if (micros > remaining || this.cap <= 0) return { ok: false, id, remainingMicros: Math.max(0, remaining) };
		this.store.put({ id, day, micros, expiresAt: now + this.ttlMs });
		return { ok: true, id, remainingMicros: remaining - micros };
	}

	/** Swaps a reservation for what the turn really cost. Once only: a
	 *  second settle, or one after it expired, changes nothing. */
	settle(id: string, actual: number): SettleResult {
		const now = this.now();
		this.tidy(now);
		const r = this.store.get(id);
		if (r) {
			this.store.addSpent(r.day, int(actual));
			this.store.remove(id);
		}
		return { settled: Boolean(r), remainingMicros: Math.max(0, this.remaining(utcDay(now)).remaining) };
	}

	status(): Status {
		const now = this.now();
		this.tidy(now);
		const day = utcDay(now);
		const { reserved, remaining } = this.remaining(day);
		return { day, capMicros: this.cap, spentMicros: this.store.spent(day), reservedMicros: reserved, remainingMicros: Math.max(0, remaining) };
	}
}

/** A store in memory, for tests. */
export function memoryStore(): Store & { days: Map<string, number> } {
	const days = new Map<string, number>();
	const open = new Map<string, Reservation>();
	return {
		days,
		spent: (day) => days.get(day) ?? 0,
		addSpent: (day, micros) => void days.set(day, (days.get(day) ?? 0) + micros),
		get: (id) => open.get(id) ?? null,
		put: (r) => void open.set(r.id, { ...r }),
		remove: (id) => void open.delete(id),
		all: () => [...open.values()],
		prune: (day) => {
			for (const d of days.keys()) if (d < day) days.delete(d);
		},
	};
}
