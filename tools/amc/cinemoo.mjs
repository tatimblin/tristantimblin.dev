/**
 * The A-List widget's watch history, from Cinemoo (cinemoo.app).
 *
 * AMC's own API sits behind a Cloudflare WAF that refuses every client but
 * the AMC app, so the history comes from Cinemoo instead: it reads the AMC
 * ticket emails Gmail forwards to tatimblin@cinemoo.party, and exports them as
 * CSV at /api/export?format=csv for the signed-in account.
 *
 * Auth is the Auth.js session cookie (__Secure-authjs.session-token), stored
 * as the CINEMOO_SESSION secret (the bare value, or a full "name=value; …"
 * cookie header). Auth.js slides the session forward on use and may answer
 * with a refreshed token; a refreshed token is written to
 * CINEMOO_ROTATED_COOKIE_FILE for the workflow to persist, so the session
 * never lapses while this keeps running.
 *
 * Writes the history in the shape src/widgets/amc/amc.ts reads, keeping the
 * AMC poster and id already on file for a film (matched by name): to D1's
 * amc_orders (store.mjs; each CSV row kept there, private), or with --json to
 * src/data/amc.json, or both with --json --d1.
 *
 * The data Worker now collects the same history daily through Cinemoo's MCP
 * server (data/src/amc/), mapping each visit with visitOrders() below: the
 * CSV and the visits go through one set of rules (ordersOf), so both give the
 * same amc.json. This script (and its session cookie) stays for a manual run
 * only; nothing schedules it. Everything but main() is pure (no node:
 * imports at the top): the Worker bundles this file.
 */

const EXPORT_URL = "https://www.cinemoo.app/api/export?format=csv";
const COOKIE_NAME = "__Secure-authjs.session-token";

function mask(secret) {
	if (secret && process.env.GITHUB_ACTIONS) console.log(`::add-mask::${secret}`);
}

/** The Cookie header for a stored secret: a bare token, or a whole header. */
export function cookieHeader(secret) {
	const s = String(secret ?? "").trim();
	return s.includes("=") ? s : `${COOKIE_NAME}=${s}`;
}

/** The refreshed session cookie(s) from Set-Cookie headers, as a Cookie
 *  header, or null when the session was not reissued. Chunked tokens
 *  (`…session-token.0`, `.1`) are kept together. */
export function rotatedCookie(setCookies, current) {
	const pairs = new Map(
		cookieHeader(current)
			.split(/;\s*/)
			.filter(Boolean)
			.map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)]),
	);
	let changed = false;
	for (const sc of setCookies) {
		const m = sc.match(/^\s*([^=;\s]+)=([^;]*)/);
		if (!m || !m[1].startsWith(COOKIE_NAME)) continue;
		// An empty value is Auth.js clearing the cookie (signed out); keeping
		// the old one at least leaves something to re-capture from.
		if (!m[2] || pairs.get(m[1]) === m[2]) continue;
		pairs.set(m[1], m[2]);
		changed = true;
	}
	return changed ? [...pairs].map(([n, v]) => `${n}=${v}`).join("; ") : null;
}

/** RFC 4180 CSV → array of rows (quoted fields, "" escapes, CRLF). */
export function parseCsv(text) {
	const rows = [];
	let row = [];
	let field = "";
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c === '"' && text[i + 1] === '"') {
				field += '"';
				i++;
			} else if (c === '"') quoted = false;
			else field += c;
		} else if (c === '"') quoted = true;
		else if (c === ",") {
			row.push(field);
			field = "";
		} else if (c === "\n" || c === "\r") {
			if (c === "\r" && text[i + 1] === "\n") i++;
			row.push(field);
			rows.push(row);
			row = [];
			field = "";
		} else field += c;
	}
	if (field || row.length) {
		row.push(field);
		rows.push(row);
	}
	return rows.filter((r) => r.some((f) => f.trim()));
}

const norm = (h) => h.toLowerCase().replace(/[^a-z]/g, "");

/** Which column holds what, from the header row. Exported for the tests. */
export function mapColumns(header) {
	const find = (...res) => {
		for (const re of res) {
			const i = header.findIndex((h) => re.test(norm(h)));
			if (i >= 0) return i;
		}
		return -1;
	};
	// Cinemoo's columns (2026-10): showLocalDate | showLocalTime | movieTitle |
	// titleRaw | format | theatreName | auditorium | seats | rating | valueCents
	// | valueSource | excluded | status | source | notes | … The looser
	// patterns are a fallback should they be renamed.
	return {
		name: find(/^movietitle$/, /^(film|movie|title)(name|title)?$/, /film|movie|title/),
		theatre: find(/^theatrename$/, /^(theat(er|re)|cinema|venue|location)(name)?$/, /theat(er|re)|cinema/),
		// One combined showtime column, or a date and a time column.
		showtime: find(/^(showtime|showtimeat|startsat|start|datetime|showdatetime)$/),
		date: find(/^showlocaldate$/, /^(date|showdate|visitdate|showtimedate)$/, /date/),
		time: find(/^showlocaltime$/, /^(time|showtimetime|starttime)$/, /time$/),
		status: find(/^status$/, /^state$/),
		excluded: find(/^excluded$/),
	};
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const p2 = (n) => String(n).padStart(2, "0");

/** Wall-clock parts of a showtime: "2024-01-10T19:45", "2024-01-10 7:45 PM",
 *  "1/10/2024" + "7:45 PM", …  Parsed as local theatre time, never shifted
 *  through a timezone (a trailing Z/offset is ignored on purpose: the widget
 *  shows the time printed on the ticket). */
export function parseShowtime(dateStr, timeStr = "") {
	const s = `${dateStr ?? ""} ${timeStr ?? ""}`.trim();
	let y, mo, d;
	let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
	if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	else if ((m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/))) {
		[mo, d, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
		if (y < 100) y += 2000;
	} else if ((m = s.match(/([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})/))) {
		mo = MONTHS.findIndex((n) => n.toLowerCase().startsWith(m[1].slice(0, 3).toLowerCase())) + 1;
		[d, y] = [Number(m[2]), Number(m[3])];
	}
	if (!(y > 1900 && mo >= 1 && mo <= 12 && d >= 1)) return null;
	const iso = `${y}-${p2(mo)}-${p2(d)}`;
	const out = {
		iso,
		date: `${MONTHS[mo - 1]} ${d}, ${y}`,
		day: DAYS[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()],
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

/** The widget's movies from CSV rows, oldest first. Exported for the tests. */
export function toMovies(rows, known = new Map(), now = new Date()) {
	return toOrders(rows, known, now).map((o) => o.movie);
}

/** Each movie with its CSV row as {column: value}, oldest first: the row is
 *  what D1 keeps privately (seats, price, order number). */
export function toOrders(rows, known = new Map(), now = new Date()) {
	const [header, ...body] = rows;
	const col = mapColumns(header);
	if (col.name < 0 || (col.showtime < 0 && col.date < 0)) {
		throw new Error(`Cinemoo CSV: no film and/or date column in header [${header.join(" | ")}]`);
	}
	const at = (r, i) => (i >= 0 ? (r[i] ?? "") : "");
	const records = body.map((r) => ({
		name: r[col.name],
		theatre: at(r, col.theatre),
		date: col.showtime >= 0 ? r[col.showtime] : r[col.date],
		time: col.showtime >= 0 ? "" : at(r, col.time),
		status: at(r, col.status),
		excluded: /^(true|yes|1|x)$/i.test(at(r, col.excluded).trim()),
		raw: Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])),
	}));
	return ordersOf(records, known, now);
}

/** Each movie with its Cinemoo visit (MCP list_visits, includeExcluded),
 *  oldest first: the visit is what D1 keeps privately (seats, price, ids).
 *  The visit's fields are the CSV's columns: title is movieTitle, date and
 *  time showLocalDate and showLocalTime ("19:45:00"), theatre theatreName;
 *  needsReview is the flag behind a "needs_review" status. */
export function visitOrders(visits, known = new Map(), now = new Date()) {
	const records = visits.map((v) => ({
		name: v?.title,
		theatre: v?.theatre ?? "",
		date: v?.date,
		time: v?.time ?? "",
		status: v?.status ?? "",
		excluded: v?.excluded === true,
		needsReview: v?.needsReview === true,
		raw: v,
	}));
	return ordersOf(records, known, now);
}

/** The rules both sources share: which showings count, and each as amc.json's
 *  movie. `records` are { name, theatre, date, time, status, excluded,
 *  needsReview?, raw }. */
function ordersOf(records, known, now) {
	const today = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
	const orders = [];
	for (const r of records) {
		const name = typeof r.name === "string" ? r.name.trim() : "";
		if (!name) continue;
		// An import Cinemoo flagged "please check" carries the email subject
		// as its title until it is confirmed in the app; it is not a film yet.
		if (/order number/i.test(name)) continue;
		if (r.needsReview) continue;
		if (/refund|cancel|review|check|fail|unread|pending/i.test(r.status ?? "")) continue;
		if (r.excluded) continue;
		const when = parseShowtime(r.date, r.time ?? "");
		if (!when) continue;
		const prior = known.get(name.toLowerCase());
		const movie = {
			id: prior?.id ?? null,
			name,
			poster: prior?.poster ?? null,
			theatre: String(r.theatre ?? "").trim() || null,
			date: when.date,
			time: when.time,
			day: when.day,
			iso: when.iso,
			start: when.start,
			...(when.iso > today ? { upcoming: true } : {}),
		};
		orders.push({ movie, raw: r.raw });
	}
	const at = (m) => String(m.start ?? m.iso);
	return orders.sort((a, b) => at(a.movie).localeCompare(at(b.movie)));
}

async function main() {
	// Loaded here, not at the top: they need node:fs, and the Worker bundles
	// this file for visitOrders.
	const [{ writeFile }, { openStores }] = await Promise.all([import("node:fs/promises"), import("./store.mjs")]);
	// Opened first: a missing D1 credential fails before Cinemoo is asked.
	const stores = openStores();
	const secret = process.env.CINEMOO_SESSION;
	if (!secret) {
		console.error("::error::CINEMOO_SESSION is not set. Copy __Secure-authjs.session-token from a signed-in cinemoo.app tab.");
		process.exit(1);
	}
	const cookie = cookieHeader(secret);
	mask(secret);
	mask(cookie);

	const res = await fetch(EXPORT_URL, {
		headers: { cookie, accept: "text/csv,*/*" },
		redirect: "manual",
		signal: AbortSignal.timeout(30_000),
	});

	// Persist a refreshed session before anything can fail.
	const next = rotatedCookie(res.headers.getSetCookie?.() ?? [], secret);
	if (next) {
		mask(next);
		if (process.env.CINEMOO_ROTATED_COOKIE_FILE) {
			await writeFile(process.env.CINEMOO_ROTATED_COOKIE_FILE, next, { encoding: "utf8", mode: 0o600 });
		}
		console.log("Cinemoo session refreshed — written for the workflow to persist.");
	}

	const text = await res.text();
	// A 403 is Cloudflare refusing the client (it blocks GitHub-hosted
	// runners' datacenter IPs), not Cinemoo refusing the session: that's a 401.
	if (res.status === 403) {
		console.error(
			`::error::Cinemoo's Cloudflare blocked the request (403, server=${res.headers.get("server")}). ` +
				"Run it from a residential IP, not a GitHub-hosted runner.",
		);
		process.exit(1);
	}
	if (res.status === 401 || (res.status >= 300 && res.status < 400)) {
		console.error(
			`::error::Cinemoo refused the session (${res.status}). Sign in at cinemoo.app and re-set CINEMOO_SESSION ` +
				"from the __Secure-authjs.session-token cookie.",
		);
		process.exit(1);
	}
	if (!res.ok) throw new Error(`${res.status} ${res.statusText} from Cinemoo export: ${text.slice(0, 200)}`);

	const rows = parseCsv(text);
	console.log(`Cinemoo CSV: ${Math.max(rows.length - 1, 0)} rows; columns: ${(rows[0] ?? []).join(" | ")}`);

	if (!(await saveHistory(stores, rows))) {
		console.error("::error::Cinemoo export parsed to no movies — not overwriting the history.");
		process.exit(1);
	}
}

/** The CSV's movies written to every store, keeping the AMC id and poster the
 *  read store has for a film. False, and nothing written, when there are none.
 *  Exported for the tests. */
export async function saveHistory(stores, rows, now = new Date()) {
	const prev = await stores.read.readAmc();
	const known = new Map(prev.movies.filter((m) => m?.name).map((m) => [m.name.toLowerCase(), m]));
	const orders = toOrders(rows, known, now);
	const movies = orders.map((o) => o.movie);
	if (!movies.length) return false;
	const upcoming = movies.filter((m) => m.upcoming).length;
	for (const store of stores.write) {
		await store.writeAmc({ updated: now.toISOString(), movies }, orders.map((o) => o.raw));
		console.log(`Wrote ${movies.length - upcoming} seen and ${upcoming} booked movies to ${store.name}`);
	}
	return true;
}

if (import.meta.main) {
	main().catch((err) => {
		console.error(`::error::${err?.stack ?? err}`);
		process.exit(1);
	});
}
