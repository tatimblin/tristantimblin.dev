// The slice of D1's API this Worker uses. D1Database satisfies it, and so does
// the bun:sqlite adapter the tests use (db.test-helper.ts), so the SQL runs
// for real in both.

export interface Statement {
	bind(...values: unknown[]): Statement;
	all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
	first<T = Record<string, unknown>>(): Promise<T | null>;
	run(): Promise<unknown>;
}

export interface DB {
	prepare(sql: string): Statement;
	/** Runs the statements in one transaction: all or none. */
	batch(statements: Statement[]): Promise<unknown[]>;
}

/** Splits rows into chunks small enough to bind as one JSON parameter. */
export function chunks<T>(rows: T[], size = 500): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
	return out;
}
