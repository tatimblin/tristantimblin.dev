// Bay Wheels' member stats, the way the Lyft app reads them: a refresh token
// minted into an access token at Lyft, then a Bearer GraphQL query at Bay
// Wheels. Ported from tatimblin/baywheels-stats (MobileAuthService.js,
// ApiService.js, StatsService.js), fetch only.
//
// THE REFRESH TOKEN ROTATES ON EVERY GRANT: ../tokens.ts stores the new one
// before anything else happens. Never log a token or a token response's body.

import { rotate, type Tokens } from "../tokens";

export const TOKEN_URL = "https://api.lyft.com/oauth2/access_token";
export const GQL_URL = "https://account.baywheels.com/bikesharefe-gql";
const ORIGIN = "https://account.baywheels.com";
const PROFILE_URL = "https://account.baywheels.com/profile";
const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/** The KV key the refresh token lives under, in the TOKENS namespace. */
export const REFRESH_KEY = "lyft_refresh_token";

/** A full-grade access token lasts ~24h; under an hour is the degraded grade
 *  (missing or malformed device headers), which may expire mid-run. */
export const DEGRADED_SECONDS = 3600;

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** LYFT_DEVICE_HEADERS: a JSON object of header names to values. Unset is
 *  allowed (the grant is degraded, not refused); malformed fails before the
 *  token is spent. */
export function deviceHeaders(raw: unknown): Record<string, string> {
	if (raw === undefined || raw === null || raw === "") return {};
	let parsed: unknown;
	try {
		parsed = JSON.parse(String(raw));
	} catch {
		throw new Error("LYFT_DEVICE_HEADERS is not JSON.");
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("LYFT_DEVICE_HEADERS is not a JSON object.");
	return Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, String(v)]));
}

export interface Grant {
	accessToken: string;
	/** True when a new refresh token was issued and stored. */
	rotated: boolean;
	expiresIn: number | null;
}

/** The refresh grant (MobileAuthService.getAccessToken): exchange the stored
 *  refresh token, store the rotated one, return the access token. */
export async function grant(f: Fetch, tokens: Tokens, creds: { basic: string; headers: Record<string, string> }): Promise<Grant> {
	const { result, rotated } = await rotate(tokens, REFRESH_KEY, "from a fresh capture (the bike-handoff workflow)", async (refresh) => {
		const res = await f(TOKEN_URL, {
			method: "POST",
			headers: { authorization: `Basic ${creds.basic}`, "content-type": "application/x-www-form-urlencoded", ...creds.headers },
			body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh }).toString(),
		});
		const text = await res.text();
		let data: { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; error?: unknown };
		try {
			data = JSON.parse(text);
		} catch {
			// The status only: the body may echo token material.
			throw new Error(`Lyft's token endpoint answered ${res.status} with something other than JSON.`);
		}
		if (res.status !== 200 || typeof data.access_token !== "string" || !data.access_token) {
			throw new Error(
				`Refresh grant failed (${res.status}, error: ${typeof data.error === "string" ? data.error : "unknown"}). ` +
					`The token may have been rotated out by another run, or revoked: re-seed ${REFRESH_KEY}.`,
			);
		}
		return { result: { accessToken: data.access_token, expiresIn: typeof data.expires_in === "number" ? data.expires_in : null }, next: data.refresh_token };
	});
	return { ...result, rotated };
}

/** The ProfileQuery both of the old auth paths sent (StatsService._statsOperation). */
export const STATS_QUERY = {
	operationName: "ProfileQuery",
	variables: {},
	query: "query ProfileQuery { member { stats { numberOfRides totalTime totalDistance { value } } } }",
};

export interface Totals {
	rides: number;
	/** Miles. */
	distance: number;
	/** Seconds. */
	duration: number;
}

/** The lifetime totals (ApiService.requestWithBearer + StatsService). A
 *  missing or non-numeric field fails: that's the old workflow's "auth likely
 *  broken" guard, and nothing is written. */
export async function memberStats(f: Fetch, accessToken: string): Promise<Totals> {
	const res = await f(GQL_URL, {
		method: "POST",
		headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}`, origin: ORIGIN, referer: PROFILE_URL, "user-agent": USER_AGENT },
		body: JSON.stringify(STATS_QUERY),
	});
	if (res.status !== 200) throw new Error(`Bay Wheels GraphQL answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
	const body = (await res.json()) as { data?: { member?: { stats?: { numberOfRides?: unknown; totalTime?: unknown; totalDistance?: { value?: unknown } } } }; errors?: unknown };
	if (body.errors) throw new Error(`Bay Wheels GraphQL errors: ${JSON.stringify(body.errors).slice(0, 300)}`);
	const s = body.data?.member?.stats;
	const t = { rides: s?.numberOfRides, distance: s?.totalDistance?.value, duration: s?.totalTime };
	if (!Number.isInteger(t.rides) || typeof t.distance !== "number" || typeof t.duration !== "number" || ![t.distance, t.duration].every(Number.isFinite)) {
		throw new Error(`Stats query returned no usable totals (auth likely broken): ${JSON.stringify(t)}`);
	}
	return t as Totals;
}
