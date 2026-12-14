import { describe, expect, test } from "bun:test";
import { parseShowtime, visitOrders } from "./api";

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

describe("visitOrders", () => {
	const v = (title, date, time, extra = {}) => ({ id: `id-${title}`, title, date, time, theatre: "AMC Kabuki 8", status: "active", excluded: false, needsReview: false, seats: ["F12"], ...extra });
	const now = new Date(2026, 9, 31);

	test("oldest first, each with its visit, keeping the AMC id and poster on file", () => {
		const visits = [v("Mean Girls", "2024-01-12", "19:00:00"), v("Ferrari", "2024-01-10", "19:45:00"), v("Future Film", "2030-01-01", "19:00:00")];
		const known = new Map([["ferrari", { id: 74138, poster: "https://example/ferrari.jpg" }]]);
		const orders = visitOrders(visits, known, now);
		expect(orders.map((o) => o.movie.name)).toEqual(["Ferrari", "Mean Girls", "Future Film"]);
		expect(orders[1].movie).toMatchObject({ id: null, poster: null, theatre: "AMC Kabuki 8", day: "Friday" });
		expect(orders[0].movie.upcoming).toBeUndefined();
		expect(orders[0].movie).toMatchObject({ id: 74138, poster: "https://example/ferrari.jpg", name: "Ferrari", time: "7:45pm", start: "2024-01-10T19:45" });
		expect(orders[0].raw).toBe(visits[1]);
		expect(orders[2].movie.upcoming).toBe(true);
	});

	test("upcoming is after the Pacific date, whatever the runner's zone", () => {
		// 6pm Pacific on the 12th is already the 13th in UTC.
		const evening = new Date("2026-12-13T02:00:00Z");
		const out = visitOrders([v("Tonight", "2026-12-12", "21:00:00"), v("Tomorrow", "2026-12-13", "19:00:00")], new Map(), evening);
		expect(out.map((o) => [o.movie.name, o.movie.upcoming ?? false])).toEqual([
			["Tonight", false],
			["Tomorrow", true],
		]);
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
