// D1's REST API over bun:sqlite with the data Worker's migrations applied, as
// a fetch for d1Client: the jobs' SQL runs for real, nothing leaves the box.

import { testDB } from "../../data/src/db.test-helper";
import { d1Client } from "./d1.mjs";

export function sqliteD1() {
	const db = testDB();
	const requests: { sql: string; params: string[] }[][] = [];
	const fetchFn = (async (_url: string, init: { body: string }) => {
		const body = JSON.parse(init.body);
		const stmts: { sql: string; params: string[] }[] = body.batch ?? [body];
		requests.push(stmts);
		try {
			const result = db.sqlite.transaction(() => stmts.map((s) => ({ results: db.sqlite.query(s.sql).all(...(s.params as never[])), success: true, meta: {} })))();
			return Response.json({ success: true, errors: [], messages: [], result });
		} catch (e) {
			return Response.json({ success: false, errors: [{ code: 7500, message: String(e) }], messages: [], result: null }, { status: 400 });
		}
	}) as unknown as typeof fetch;
	return { db, requests, d1: d1Client({ token: "test-token", accountId: "acct", fetchFn, sleep: async () => {} }) };
}
