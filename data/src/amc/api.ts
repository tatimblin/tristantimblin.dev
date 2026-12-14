// Cinemoo's MCP server (www.cinemoo.app/api/mcp), the way the Worker reads
// the A-List history: an OAuth 2.1 refresh grant (a public client, no secret)
// trades the refresh token in KV for an hour's access token, then
// list_visits pages through every visit, excluded ones included; visitOrders
// (below) drops the ones that don't count and maps the rest to amc.json's
// movies. AMC's own API refuses every client but the AMC app (a Cloudflare
// WAF), so the history comes from Cinemoo, which reads the AMC ticket emails
// Gmail forwards to it.
//
// THE REFRESH TOKEN ROTATES ON EVERY USE: ../tokens.ts stores the new one
// before anything else happens. Never log a token or a response that carries one.

import { localDate } from "@whois/domain/time";
import { rotate, type Tokens } from "../tokens";
import type { Movie } from "./rows";

/** The KV key the refresh token lives under, in the TOKENS namespace. */
export const REFRESH_KEY = "cinemoo_refresh_token";

export const TOKEN_URL = "https://www.cinemoo.app/api/oauth/token";
export const MCP_URL = "https://www.cinemoo.app/api/mcp";
/** The public client the token was issued to (OAuth dynamic registration). */
export const CLIENT_ID = "cmoo_client_-XnbuSpet5NUUsgGaFTETg";
const PROTOCOL = "2025-06-18";
/** list_visits' largest page. */
const PAGE = 200;

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface Auth {
	accessToken: string;
	/** True when a new refresh token was issued and stored. */
	rotated: boolean;
}

/** The refresh grant: exchange the stored refresh token, store the rotated
 *  one, return the access token. */
export async function authenticate(f: Fetch, tokens: Tokens): Promise<Auth> {
	const { result, rotated } = await rotate(tokens, REFRESH_KEY, "from a sign-in to Cinemoo's MCP (data/README.md)", async (refresh) => {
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
		return { result: body.access_token, next: body.refresh_token };
	});
	return { accessToken: result, rotated };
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

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const p2 = (n: number) => String(n).padStart(2, "0");

export interface Showtime {
	iso: string;
	date: string;
	day: string;
	time: string | null;
	start: string | null;
}

/** Wall-clock parts of a showtime: "2024-01-10T19:45", "2024-01-10 7:45 PM",
 *  "1/10/2024" + "7:45 PM", …  Parsed as local theatre time, never shifted
 *  through a timezone (a trailing Z/offset is ignored on purpose: the widget
 *  shows the time printed on the ticket). */
export function parseShowtime(dateStr: string | null | undefined, timeStr: string | null = ""): Showtime | null {
	const s = `${dateStr ?? ""} ${timeStr ?? ""}`.trim();
	let y = 0;
	let mo = 0;
	let d = 0;
	let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
	if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	else if ((m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/))) {
		[mo, d, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
		if (y < 100) y += 2000;
	} else if ((m = s.match(/([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})/))) {
		const name = m[1]!.slice(0, 3).toLowerCase();
		mo = MONTHS.findIndex((n) => n.toLowerCase().startsWith(name)) + 1;
		[d, y] = [Number(m[2]), Number(m[3])];
	}
	if (!m || !(y > 1900 && mo >= 1 && mo <= 12 && d >= 1)) return null;
	const iso = `${y}-${p2(mo)}-${p2(d)}`;
	const out: Showtime = {
		iso,
		date: `${MONTHS[mo - 1]} ${d}, ${y}`,
		day: DAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]!,
		time: null,
		start: null,
	};
	// The time: after the date in an ISO stamp, or anywhere in the rest.
	const rest = s.replace(m[0], " ");
	const t = rest.match(/(?:T|\s|^)(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([AaPp])?\.?[Mm]?\.?/);
	if (t) {
		let h = Number(t[1]);
		const ap = t[3]?.toLowerCase();
		if (ap === "p" && h < 12) h += 12;
		if (ap === "a" && h === 12) h = 0;
		out.start = `${iso}T${p2(h)}:${t[2]}`;
		out.time = `${h % 12 || 12}:${t[2]}${h < 12 ? "am" : "pm"}`;
	}
	return out;
}

/** A movie amc.json already has, by lowercased name: its AMC id and poster carry over. */
export type Known = Map<string, Pick<Movie, "id" | "poster">>;

/** Which visits count, each as amc.json's movie with the visit itself (what
 *  D1 keeps privately: seats, price, ids), oldest first. A visit's time is
 *  "19:45:00"; needsReview marks an import Cinemoo wants confirmed. A
 *  booking dated after `now`'s Pacific date is marked `upcoming` (for the
 *  card and enrich; the tools read the date). */
export function visitOrders(visits: Visit[], known: Known = new Map(), now = new Date()): { movie: Movie; raw: Visit }[] {
	const today = localDate(now);
	const orders: { movie: Movie; raw: Visit }[] = [];
	for (const v of visits) {
		const name = typeof v?.title === "string" ? v.title.trim() : "";
		if (!name) continue;
		// An import Cinemoo flagged "please check" carries the email subject
		// as its title until it is confirmed in the app; it is not a film yet.
		if (/order number/i.test(name)) continue;
		if (v.needsReview === true) continue;
		if (/refund|cancel|review|check|fail|unread|pending/i.test(v.status ?? "")) continue;
		if (v.excluded === true) continue;
		const when = parseShowtime(v.date, v.time ?? "");
		if (!when) continue;
		const prior = known.get(name.toLowerCase());
		orders.push({
			movie: {
				id: prior?.id ?? null,
				name,
				poster: prior?.poster ?? null,
				theatre: String(v.theatre ?? "").trim() || null,
				date: when.date,
				time: when.time,
				day: when.day,
				iso: when.iso,
				start: when.start,
				...(when.iso > today ? { upcoming: true as const } : {}),
			},
			raw: v,
		});
	}
	const at = (m: Movie) => String(m.start ?? m.iso);
	return orders.sort((a, b) => at(a.movie).localeCompare(at(b.movie)));
}
