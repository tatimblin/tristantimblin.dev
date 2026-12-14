// The budget ledger's store (src/budget/ledger.ts) in memory, for tests and
// the eval stub; the Durable Object's is SQLite (src/budget/sql-store.ts).

import type { Reservation, Store } from "../src/budget/ledger";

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
