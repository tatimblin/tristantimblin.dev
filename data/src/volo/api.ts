// Volo's Hasura GraphQL, the way tools/volo/fetch.mjs read it: a webRefresh
// mutation trades the refresh token for a ~12h access token, then the Seasons
// query runs with it as the PLAYER role. The queries and the rules that make
// the file are tools/volo/lib.mjs, shared with fetch.mjs.
//
// THE REFRESH TOKEN ROTATES ON EVERY USE: the old one may die the moment a
// new one is issued. So the new one is written to KV before anything else
// happens, and if that write fails the run fails: an access token is no use
// once the chain is stranded. Never log a token or a response that carries one.

import { ENDPOINT, REFRESH, UA } from "../../../tools/volo/lib.mjs";

/** The KV key the refresh token lives under, in the TOKENS namespace. */
export const REFRESH_KEY = "volo_refresh_token";

/** The slice of KVNamespace this uses. */
export interface Tokens {
	get(key: string): Promise<string | null>;
	put(key: string, value: string): Promise<void>;
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** The TOKENS binding, checked: a missing binding fails before anything is spent. */
export function tokensOf(env: Record<string, unknown>): Tokens {
	const kv = env.TOKENS as Partial<Tokens> | undefined;
	if (!kv || typeof kv.get !== "function" || typeof kv.put !== "function") {
		throw new Error("TOKENS (the KV namespace holding the Volo refresh token) is not bound.");
	}
	return kv as Tokens;
}

/** One GraphQL call. `secrets` are cut out of any error before it's thrown:
 *  Hasura's messages can quote a variable back. */
export async function graphql<T>(f: Fetch, query: string, variables: Record<string, unknown>, accessToken: string | null, secrets: string[] = []): Promise<T> {
	const scrub = (s: string) => secrets.reduce((out, t) => (t ? out.split(t).join("[token]") : out), s).slice(0, 300);
	const res = await f(ENDPOINT, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			// Cloudflare in front of volosports.com 403s a non-browser client.
			"user-agent": UA,
			// game_scores is visible only to PLAYER: without the role the scores
			// come back as a schema error.
			...(accessToken ? { authorization: `Bearer ${accessToken}`, "x-hasura-role": "PLAYER" } : {}),
		},
		body: JSON.stringify({ query, variables }),
		signal: AbortSignal.timeout(30_000),
	});
	if (!res.ok) throw new Error(`${res.status} from the Volo API${res.status === 403 ? " (Cloudflare rejected the client, not the token)" : ""}`);
	let body: { data?: T; errors?: { message?: unknown }[] };
	try {
		body = JSON.parse(await res.text());
	} catch {
		throw new Error(`The Volo API answered ${res.status} with something other than JSON.`);
	}
	if (body.errors?.length) throw new Error(scrub(body.errors.map((e) => String(e.message)).join("; ")));
	if (!body.data) throw new Error("The Volo API answered with no data.");
	return body.data;
}

export interface Auth {
	userId: string;
	username: string | null;
	accessToken: string;
	/** True when a new refresh token was issued and stored. */
	rotated: boolean;
}

/** Writes the rotated token, trying three times: by now the old one may be dead. */
async function store(tokens: Tokens, token: string) {
	let last: unknown;
	for (let i = 0; i < 3; i++) {
		try {
			await tokens.put(REFRESH_KEY, token);
			return;
		} catch (e) {
			last = e;
		}
	}
	throw new Error(
		`Got an access token but could NOT store the rotated refresh token in KV (${String(last).slice(0, 200)}). ` +
			`The old token is spent: re-seed ${REFRESH_KEY} (volo-sports skill login, then volo-handoff.yml with overwrite=yes).`,
	);
}

/** webRefresh: exchange the stored refresh token, store the rotated one,
 *  return the access token and the account. */
export async function authenticate(f: Fetch, tokens: Tokens): Promise<Auth> {
	const refresh = await tokens.get(REFRESH_KEY);
	if (!refresh) throw new Error(`No ${REFRESH_KEY} in TOKENS: seed it with the volo-handoff workflow.`);
	let auth: { _id?: unknown; username?: unknown; token?: unknown; web_auth_refresh_token?: unknown } | null | undefined;
	try {
		({ webRefresh: auth } = await graphql<{ webRefresh: typeof auth }>(f, REFRESH, { t: refresh }, null, [refresh]));
	} catch (e) {
		// Volo's answer to a revoked or expired refresh token ("Session not
		// found", or Hasura's generic action failure). Not worth a retry: it
		// needs a human with a browser.
		const message = String((e as Error).message);
		if (message.includes("Session not found") || message.includes("http exception when calling webhook")) {
			throw new Error(`Volo rejected the refresh token (${message}). Re-authenticate with the volo-sports skill and re-seed ${REFRESH_KEY}.`);
		}
		throw e;
	}
	if (!auth || typeof auth.token !== "string" || !auth.token || typeof auth._id !== "string" || !auth._id) {
		throw new Error("webRefresh answered without an access token or a user id.");
	}
	// Store FIRST. Only a replacement is written: an answer without a new
	// refresh token leaves the old one alive.
	const next = auth.web_auth_refresh_token;
	const rotated = typeof next === "string" && !!next && next !== refresh;
	if (rotated) await store(tokens, next);
	return { userId: auth._id, username: typeof auth.username === "string" ? auth.username : null, accessToken: auth.token, rotated };
}
