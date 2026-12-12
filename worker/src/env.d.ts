// wrangler.jsonc bundles .csv files as text (a "Text" module rule).
declare module "*.csv" {
	const text: string;
	export default text;
}

// The slice of the Workers runtime's types this Worker uses (it has no
// @cloudflare/workers-types): a SQLite-backed Durable Object (budget/do.ts).
interface DurableObjectSqlCursor<T> {
	toArray(): T[];
	one(): T;
}
interface DurableObjectState {
	storage: { sql: { exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): DurableObjectSqlCursor<T> } };
	blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
}
declare module "cloudflare:workers" {
	export abstract class DurableObject<Env = unknown> {
		protected ctx: DurableObjectState;
		protected env: Env;
		constructor(ctx: DurableObjectState, env: Env);
	}
}
