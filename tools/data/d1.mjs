/**
 * The data D1 (tristantimblin-data) for jobs that run outside Cloudflare,
 * like the AMC scripts run by hand (tools/amc/), over the REST API:
 *
 *   POST /client/v4/accounts/{account}/d1/database/{id}/query
 *   { "sql", "params" }  or  { "batch": [{ "sql", "params" }, ...] }
 *   → { success, errors, result: [{ results: [rows], success, meta }] }
 *
 * https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/
 *
 * The API lists params as strings: callers bind strings, and rows go in as
 * one JSON string (json_each) rather than one parameter per value. D1 takes
 * at most 100 bound parameters a statement; more is refused here, before a
 * request.
 *
 * Writes need the token's D1: Edit (D1: Read alone is refused since 2025-05).
 * Env: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID. The
 * token is masked under Actions and never appears in an error.
 */

export const DATABASE_ID = "28ad41f0-93b4-4e36-824e-e1b37491acae";
export const MAX_PARAMS = 100;
const API = "https://api.cloudflare.com/client/v4";

export class D1Error extends Error {}

/**
 * A client for one database. `fetchFn` and `sleep` are for the tests.
 * @param {{ token?: string, accountId?: string, databaseId?: string, fetchFn?: typeof fetch, sleep?: (ms: number) => Promise<void>, attempts?: number }} [options]
 */
export function d1Client({
	token,
	accountId,
	databaseId = DATABASE_ID,
	fetchFn = fetch,
	sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
	attempts = 4,
} = {}) {
	if (!token) throw new D1Error("No Cloudflare API token (CLOUDFLARE_API_TOKEN, with D1: Edit).");
	if (!accountId) throw new D1Error("No Cloudflare account id (CLOUDFLARE_ACCOUNT_ID).");
	const url = `${API}/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/query`;

	const check = ({ sql, params = [] }) => {
		if (typeof sql !== "string" || !sql.trim()) throw new D1Error("A statement needs its sql.");
		if (!Array.isArray(params)) throw new D1Error(`params must be an array: ${sql.slice(0, 80)}`);
		if (params.length > MAX_PARAMS) throw new D1Error(`${params.length} params in one statement; D1 takes ${MAX_PARAMS}: ${sql.slice(0, 80)}`);
		return { sql, params };
	};

	/** One request; retries a 429, a 5xx or a dropped connection with backoff. */
	async function post(body) {
		for (let attempt = 1; ; attempt++) {
			let res;
			let retry;
			try {
				res = await fetchFn(url, {
					method: "POST",
					headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
					body: JSON.stringify(body),
					signal: AbortSignal.timeout(30_000),
				});
				retry = res.status === 429 || res.status >= 500;
			} catch (err) {
				if (attempt >= attempts) throw new D1Error(`D1 request failed after ${attempt} tries (${err?.name ?? "Error"})`);
				retry = true;
			}
			if (retry && attempt < attempts) {
				const after = Number(res?.headers?.get?.("retry-after"));
				await sleep(after > 0 ? Math.min(after, 30) * 1000 : 500 * 2 ** (attempt - 1));
				continue;
			}
			const json = await res.json().catch(() => null);
			if (!res.ok || !json?.success) {
				const errors = (json?.errors ?? []).map((e) => `${e.code}: ${e.message}`).join("; ");
				throw new D1Error(`D1 ${res.status}${errors ? ` (${errors})` : ""}`);
			}
			const failed = (json.result ?? []).findIndex((r) => r?.success === false);
			if (failed >= 0) throw new D1Error(`D1 statement ${failed + 1} failed`);
			return json.result ?? [];
		}
	}

	return {
		/** One statement's rows. */
		async query(sql, params = []) {
			const [r] = await post(check({ sql, params }));
			return r?.results ?? [];
		},
		/** Several statements in one request, each one's rows in order. The
		 *  binding's batch is one transaction; the REST docs don't say so for
		 *  `batch`, so callers keep every batch safe to re-run whole. */
		async batch(statements) {
			if (!statements.length) return [];
			const result = await post({ batch: statements.map(check) });
			return result.map((r) => r?.results ?? []);
		},
	};
}

/** The client from the environment, the token masked under Actions. */
export function d1FromEnv(env = process.env) {
	const token = env.CLOUDFLARE_API_TOKEN?.trim();
	if (token && env.GITHUB_ACTIONS) console.log(`::add-mask::${token}`);
	return d1Client({ token, accountId: env.CLOUDFLARE_ACCOUNT_ID?.trim(), databaseId: env.D1_DATABASE_ID?.trim() || DATABASE_ID });
}
