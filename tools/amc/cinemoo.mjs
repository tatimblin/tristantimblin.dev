/**
 * The A-List widget's watch history, from Cinemoo (cinemoo.app).
 *
 * AMC's own API sits behind a Cloudflare WAF that refuses every client but
 * the AMC app, so the history comes from Cinemoo instead: it reads the AMC
 * ticket emails Gmail forwards to tatimblin@cinemoo.party. The data Worker
 * collects it daily through Cinemoo's MCP server (data/src/amc/) and maps
 * each visit with visitOrders() below into the shape src/widgets/amc/amc.ts
 * reads. Pure (no node: imports): the Worker bundles this file.
 */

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

/** Each movie with its Cinemoo visit (MCP list_visits, includeExcluded),
 *  oldest first: the visit is what D1 keeps privately (seats, price, ids).
 *  A visit's time is "19:45:00"; needsReview marks an import Cinemoo wants confirmed. */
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

/** Which showings count, and each as amc.json's movie. `records` are { name, theatre, date, time, status, excluded,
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
