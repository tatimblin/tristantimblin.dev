import { describe, expect, test } from "bun:test";
import { cookieHeader, mapColumns, parseCsv, parseShowtime, rotatedCookie, toMovies, toOrders, visitOrders } from "./cinemoo.mjs";

describe("parseCsv", () => {
	test("quotes, escaped quotes, commas and CRLF", () => {
		expect(parseCsv('a,b\r\n"Dune: Part Two","AMC Metreon 16, SF"\r\n"Say ""hi""",x\n')).toEqual([
			["a", "b"],
			["Dune: Part Two", "AMC Metreon 16, SF"],
			['Say "hi"', "x"],
		]);
	});
});

describe("parseShowtime", () => {
	test("ISO stamp keeps the printed wall-clock time", () => {
		expect(parseShowtime("2024-01-10T19:45:00Z")).toEqual({
			iso: "2024-01-10",
			date: "January 10, 2024",
			day: "Wednesday",
			time: "7:45pm",
			start: "2024-01-10T19:45",
		});
	});
	test("US date plus 12-hour time", () => {
		expect(parseShowtime("1/13/2024", "11:45 AM")).toMatchObject({ iso: "2024-01-13", time: "11:45am", start: "2024-01-13T11:45" });
		expect(parseShowtime("1/13/2024", "12:05 AM")).toMatchObject({ start: "2024-01-13T00:05", time: "12:05am" });
	});
	test("long date without a time", () => {
		expect(parseShowtime("January 12, 2024")).toMatchObject({ iso: "2024-01-12", time: null, start: null });
	});
	test("garbage is null", () => {
		expect(parseShowtime("soon")).toBeNull();
	});
});

describe("mapColumns", () => {
	test("finds film, theater and showtime by name", () => {
		expect(mapColumns(["Film", "Theater", "Showtime", "Seat", "Format"])).toMatchObject({ name: 0, theatre: 1, showtime: 2 });
		expect(mapColumns(["movie_title", "date", "time", "cinema"])).toMatchObject({ name: 0, date: 1, time: 2, theatre: 3 });
	});
});

describe("toMovies", () => {
	const rows = [
		["Film", "Theater", "Date", "Time", "Status"],
		["Mean Girls", "AMC Metreon 16", "2024-01-12", "7:00 PM", ""],
		["Ferrari", "AMC Kabuki 8", "2024-01-10", "7:45 PM", ""],
		["Refunded Film", "AMC Kabuki 8", "2024-01-11", "7:00 PM", "Refunded"],
		["Future Film", "AMC Kabuki 8", "2030-01-01", "7:00 PM", ""],
	];
	const known = new Map([["ferrari", { id: 74138, poster: "https://example/ferrari.jpg" }]]);
	const movies = toMovies(rows, known, new Date(2026, 9, 31));

	test("oldest first, refunds dropped", () => {
		expect(movies.map((m) => m.name)).toEqual(["Ferrari", "Mean Girls", "Future Film"]);
	});
	test("keeps the AMC poster and id on file", () => {
		expect(movies[0]).toMatchObject({ id: 74138, poster: "https://example/ferrari.jpg", theatre: "AMC Kabuki 8", day: "Wednesday" });
		expect(movies[1]).toMatchObject({ id: null, poster: null });
	});
	test("a future showtime is upcoming", () => {
		expect(movies[2].upcoming).toBe(true);
		expect(movies[0].upcoming).toBeUndefined();
	});
	test("Cinemoo's real header: times kept; unconfirmed and excluded rows dropped", () => {
		const real = [
			["showLocalDate", "showLocalTime", "movieTitle", "titleRaw", "format", "theatreName", "excluded", "status"],
			["2024-01-10", "19:45", "Ferrari", "FERRARI", "Laser", "AMC Kabuki 8", "false", "ok"],
			["2023-12-25", "", "Your AMC Order Number 781465127 from 12/25/2023", "", "", "", "false", "needs_review"],
			["2025-03-05", "12:00", "Some Film", "", "", "AMC Metreon 16", "true", "ok"],
		];
		const out = toMovies(real, new Map(), new Date(2026, 9, 31));
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({ name: "Ferrari", theatre: "AMC Kabuki 8", time: "7:45pm", start: "2024-01-10T19:45" });
	});
	test("names the header when it cannot map it", () => {
		expect(() => toMovies([["a", "b"]])).toThrow("[a | b]");
	});
});

describe("visitOrders", () => {
	const v = (title, date, time, extra = {}) => ({ id: `id-${title}`, title, date, time, theatre: "AMC Kabuki 8", status: "active", excluded: false, needsReview: false, seats: ["F12"], ...extra });
	const now = new Date(2026, 9, 31);

	test("the same movies as the CSV's rows for the same showings, each with its visit", () => {
		const visits = [v("Mean Girls", "2024-01-12", "19:00:00"), v("Ferrari", "2024-01-10", "19:45:00"), v("Future Film", "2030-01-01", "19:00:00")];
		const rows = [
			["showLocalDate", "showLocalTime", "movieTitle", "theatreName", "excluded", "status"],
			...visits.map((x) => [x.date, x.time.slice(0, 5), x.title, x.theatre, "false", "ok"]),
		];
		const known = new Map([["ferrari", { id: 74138, poster: "https://example/ferrari.jpg" }]]);
		const orders = visitOrders(visits, known, now);
		expect(orders.map((o) => o.movie)).toEqual(toOrders(rows, known, now).map((o) => o.movie));
		expect(orders[0].movie).toMatchObject({ id: 74138, name: "Ferrari", time: "7:45pm", start: "2024-01-10T19:45" });
		expect(orders[0].raw).toBe(visits[1]);
		expect(orders[2].movie.upcoming).toBe(true);
	});

	test("drops excluded, cancelled, refunded, unconfirmed, order-number and undated visits", () => {
		const out = visitOrders(
			[
				v("Kept", "2024-01-10", null, { theatre: null }),
				v("Excluded", "2024-01-10", "19:00:00", { excluded: true }),
				v("Cancelled", "2024-01-10", "19:00:00", { status: "cancelled" }),
				v("Refunded", "2024-01-10", "19:00:00", { status: "refunded" }),
				v("Review", "2024-01-10", "19:00:00", { needsReview: true }),
				v("Your AMC Order Number 1 from 1/1/2024", "2024-01-01", null),
				v("Undated", null, null),
				v("", "2024-01-10", null),
				null,
			],
			new Map(),
			now,
		);
		expect(out.map((o) => o.movie)).toEqual([{ id: null, name: "Kept", poster: null, theatre: null, date: "January 10, 2024", time: null, day: "Wednesday", iso: "2024-01-10", start: null }]);
	});
});

describe("session cookie", () => {
	test("a bare token becomes the Auth.js cookie", () => {
		expect(cookieHeader(" abc ")).toBe("__Secure-authjs.session-token=abc");
		expect(cookieHeader("x=1; y=2")).toBe("x=1; y=2");
	});
	test("a reissued token is picked up; others and clears are ignored", () => {
		const sc = ["__Secure-authjs.session-token=new; Path=/; HttpOnly", "ph_x=1; Path=/"];
		expect(rotatedCookie(sc, "old")).toBe("__Secure-authjs.session-token=new");
		expect(rotatedCookie(["__Secure-authjs.session-token=; Max-Age=0"], "old")).toBeNull();
		expect(rotatedCookie(["__Secure-authjs.session-token=old"], "old")).toBeNull();
	});
});
