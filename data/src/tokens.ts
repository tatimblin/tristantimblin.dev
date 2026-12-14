// A refresh token that rotates on every use, kept in the TOKENS KV namespace
// (Lyft, Cinemoo, Volo). The old token may die the moment a new one is
// issued, so the new one is written to KV before anything else happens, and
// if that write fails the run fails: an access token is no use once the chain
// is stranded. Each vendor's exchange stays in its own file; only this KV
// dance is shared. Never log a token or a response that carries one.

/** The slice of KVNamespace this uses. */
export interface Tokens {
	get(key: string): Promise<string | null>;
	put(key: string, value: string): Promise<void>;
}

/** The TOKENS binding, checked: a missing binding fails before anything is
 *  spent. `vendor` names whose token it holds, for the error. */
export function tokensOf(env: Record<string, unknown>, vendor: string): Tokens {
	const kv = env.TOKENS as Partial<Tokens> | undefined;
	if (!kv || typeof kv.get !== "function" || typeof kv.put !== "function") {
		throw new Error(`TOKENS (the KV namespace holding the ${vendor} refresh token) is not bound.`);
	}
	return kv as Tokens;
}

/** Writes the rotated token, trying three times: by now the old one may be dead. */
async function store(tokens: Tokens, key: string, token: string, reseed: string) {
	let last: unknown;
	for (let i = 0; i < 3; i++) {
		try {
			await tokens.put(key, token);
			return;
		} catch (e) {
			last = e;
		}
	}
	throw new Error(
		`Got an access token but could NOT store the rotated refresh token in KV (${String(last).slice(0, 200)}). ` +
			`The old token is spent: re-seed ${key} ${reseed}.`,
	);
}

/** Reads the refresh token under `key`, hands it to `exchange`, and stores
 *  the `next` one it returns before returning anything. Only a replacement is
 *  written: an answer without a new refresh token leaves the old one alive.
 *  `reseed` says how to put a fresh one in KV (data/README.md). */
export async function rotate<T>(
	tokens: Tokens,
	key: string,
	reseed: string,
	exchange: (refresh: string) => Promise<{ result: T; next: unknown }>,
): Promise<{ result: T; rotated: boolean }> {
	const refresh = await tokens.get(key);
	if (!refresh) throw new Error(`No ${key} in TOKENS: seed it ${reseed}.`);
	const { result, next } = await exchange(refresh);
	const rotated = typeof next === "string" && !!next && next !== refresh;
	if (rotated) await store(tokens, key, next, reseed);
	return { result, rotated };
}
