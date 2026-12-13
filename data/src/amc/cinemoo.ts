// Cinemoo's MCP server (www.cinemoo.app/api/mcp), the way the Worker reads
// the A-List history: an OAuth 2.1 refresh grant (a public client, no secret)
// trades the refresh token in KV for an hour's access token, then
// list_visits pages through every visit, excluded ones included (the rules
// that drop them are tools/amc/cinemoo.mjs's, shared with the CSV path).
//
// THE REFRESH TOKEN ROTATES ON EVERY USE: the old one dies the moment a new
// one is issued. So the new one is written to KV before anything else
// happens, and if that write fails the run fails: an access token is no use
// once the chain is stranded. Never log a token or a response that carries one.

/** The KV key the refresh token lives under, in the TOKENS namespace. */
export const REFRESH_KEY = "cinemoo_refresh_token";

export const TOKEN_URL = "https://www.cinemoo.app/api/oauth/token";
export const MCP_URL = "https://www.cinemoo.app/api/mcp";
/** The public client the token was issued to (OAuth dynamic registration). */
export const CLIENT_ID = "cmoo_client_-XnbuSpet5NUUsgGaFTETg";
const PROTOCOL = "2025-06-18";
/** list_visits' largest page. */
const PAGE = 200;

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
		throw new Error("TOKENS (the KV namespace holding the Cinemoo refresh token) is not bound.");
	}
	return kv as Tokens;
}

/** Writes the rotated token, trying three times: by now the old one is dead. */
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
			`The old token is spent: sign in to Cinemoo's MCP again and re-seed ${REFRESH_KEY} (data/README.md).`,
	);
}

export interface Auth {
	accessToken: string;
	/** True when a new refresh token was issued and stored. */
	rotated: boolean;
}

/** The refresh grant: exchange the stored refresh token, store the rotated
 *  one, return the access token. */
export async function authenticate(f: Fetch, tokens: Tokens): Promise<Auth> {
	const refresh = await tokens.get(REFRESH_KEY);
	if (!refresh) throw new Error(`No ${REFRESH_KEY} in TOKENS: seed it (data/README.md).`);
	const res = await f(TOKEN_URL, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
		body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: CLIENT_ID, resource: MCP_URL }).toString(),
		signal: AbortSignal.timeout(30_000),
	});
	let body: { access_token?: unknown; refresh_token?: unknown; error?: unknown } = {};
	try {
		body = JSON.parse(await res.text());
	} catch {
		// Reported below by status; the body is never quoted (it may hold a token).
	}
	if (!res.ok) {
		// invalid_grant is a revoked, expired or already-spent token: it needs
		// a human with a browser, not a retry.
		const code = typeof body.error === "string" ? body.error.replace(/[^a-z_]/g, "").slice(0, 40) : "";
		throw new Error(
			`Cinemoo refused the refresh token (${res.status}${code ? ` ${code}` : ""})` +
				(res.status === 403 ? ": Cloudflare refused the client, not the token." : `. Sign in again and re-seed ${REFRESH_KEY}.`),
		);
	}
	if (typeof body.access_token !== "string" || !body.access_token) throw new Error("Cinemoo's token endpoint answered without an access token.");
	// Store FIRST. Only a replacement is written: an answer without a new
	// refresh token leaves the old one alive.
	const next = body.refresh_token;
	const rotated = typeof next === "string" && !!next && next !== refresh;
	if (rotated) await store(tokens, next);
	return { accessToken: body.access_token, rotated };
}

/** A JSON-RPC answer from a Streamable HTTP response: plain JSON, or an SSE
 *  stream whose `data:` lines carry it (the one with our id). */
export function rpcBody(text: string, contentType: string | null, id: number | undefined): { result?: unknown; error?: { message?: unknown } } | null {
	if (!text.trim()) return null;
	if (!(contentType ?? "").includes("text/event-stream")) return JSON.parse(text);
	// Events are separated by blank lines; an event's data lines join with \n.
	const messages = text
		.split(/\r?\n\r?\n/)
		.map((ev) =>
			ev
				.split(/\r?\n/)
				.filter((l) => l.startsWith("data:"))
				.map((l) => l.slice(5).replace(/^ /, ""))
				.join("\n"),
		)
		.filter(Boolean)
		.map((d) => JSON.parse(d) as { id?: unknown; result?: unknown; error?: { message?: unknown } });
	return messages.find((m) => m.id === id) ?? messages.at(-1) ?? null;
}

/** An MCP session over Streamable HTTP: initialize, then tools/call. The
 *  server may hand back an mcp-session-id (sent on every later request) or
 *  none (stateless, as Cinemoo's is today). */
export async function mcpClient(f: Fetch, accessToken: string) {
	let session: string | null = null;
	let next = 1;
	async function rpc(method: string, params?: unknown, notify = false) {
		const id = notify ? undefined : next++;
		const res = await f(MCP_URL, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				authorization: `Bearer ${accessToken}`,
				"mcp-protocol-version": PROTOCOL,
				...(session ? { "mcp-session-id": session } : {}),
			},
			body: JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, ...(params === undefined ? {} : { params }) }),
			signal: AbortSignal.timeout(60_000),
		});
		session = res.headers.get("mcp-session-id") ?? session;
		const text = await res.text();
		if (!res.ok) throw new Error(`${res.status} from Cinemoo's MCP server (${method})${res.status === 401 ? ": the access token was refused" : ""}`);
		if (notify) return null;
		let body;
		try {
			body = rpcBody(text, res.headers.get("content-type"), id);
		} catch {
			throw new Error(`Cinemoo's MCP server answered ${method} with something other than JSON-RPC.`);
		}
		if (!body) throw new Error(`Cinemoo's MCP server answered ${method} with nothing.`);
		if (body.error) throw new Error(`Cinemoo's MCP server: ${String(body.error.message).slice(0, 200)} (${method})`);
		return body.result;
	}
	await rpc("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "tristantimblin-data", version: "1" } });
	await rpc("notifications/initialized", undefined, true);
	return {
		/** One tool's structuredContent; a tool error is thrown. */
		async call<T>(name: string, args: Record<string, unknown>): Promise<T> {
			const r = (await rpc("tools/call", { name, arguments: args })) as { isError?: boolean; structuredContent?: T; content?: { type: string; text?: string }[] } | null;
			const text = r?.content?.find((c) => c.type === "text")?.text;
			if (r?.isError) throw new Error(`Cinemoo's ${name} failed: ${String(text).slice(0, 200)}`);
			if (r?.structuredContent !== undefined) return r.structuredContent;
			if (text) return JSON.parse(text) as T;
			throw new Error(`Cinemoo's ${name} answered with no content.`);
		},
	};
}

/** One of list_visits' visits: the fields the mapping reads. The rest
 *  (seats, prices, ids) ride along into amc_orders.raw, private. */
export interface Visit {
	id?: string;
	date?: string;
	time?: string | null;
	title?: string;
	theatre?: string | null;
	status?: string;
	excluded?: boolean;
	needsReview?: boolean;
	posterPath?: string | null;
	[field: string]: unknown;
}

/** Every visit, excluded ones included, paged by offset until !hasMore. */
export async function listVisits(mcp: Awaited<ReturnType<typeof mcpClient>>): Promise<Visit[]> {
	const visits: Visit[] = [];
	for (let page = 0; ; page++) {
		const r = await mcp.call<{ visits?: unknown; hasMore?: unknown; total?: unknown }>("list_visits", { includeExcluded: true, limit: PAGE, offset: visits.length });
		if (!Array.isArray(r?.visits)) throw new Error("list_visits answered without a visits list.");
		visits.push(...(r.visits as Visit[]));
		if (!r.hasMore) break;
		// hasMore with an empty page would loop forever; so would a server
		// that ignores offset (caught by the page cap).
		if (!r.visits.length || page >= 50) throw new Error(`list_visits kept paging (${visits.length} visits, total ${String(r.total)}).`);
	}
	return visits;
}
