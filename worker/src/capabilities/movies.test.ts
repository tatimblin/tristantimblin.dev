import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader } from "../core/source";
import { filmCard } from "./movies";
import { dataStub, testLoader } from "../../test-support/data-stub";
import { frameOf, rowsOf } from "../../test-support/cards";

const TODAY = "2026-12-12";

/** Runs movies on the stand-in Data Worker, as of TODAY. */
async function run(input: Record<string, unknown>, empty: string[] = []) {
	const call = REGISTRY.call("movies", input, TODAY);
	if (!call) throw new Error(`doesn't parse: ${JSON.stringify(input)}`);
	const calls: { source: string; tool: string; input: Record<string, unknown> }[] = [];
	const o = await REGISTRY.run(call, { load: testLoader({ today: TODAY, empty, calls }), today: TODAY });
	return { ...o, calls };
}

/** The words are grounded in the facts and the cards' own text. */
const grounded = (o: Awaited<ReturnType<typeof run>>) => ungrounded(o.text, [...o.facts, ...o.widgets.map((w) => w.text)]);

describe("movies", () => {
	test("next: the booking, one row with its poster (drawn large) and IMDb page", async () => {
		const o = await run({ verb: "now" });
		expect(o.ok).toBe(true);
		expect(o.calls).toEqual([{ source: "amc", tool: "upcoming", input: {} }]);
		expect(o.text).toBe("I'm booked to see Avatar: Fire and Ash on Friday, Dec 18.");
		expect(o.widgets).toHaveLength(1);
		expect(o.widgets[0]).toEqual({
			kind: "card",
			v: 1,
			data: {
				name: "amc",
				title: "AMC · next",
				parts: [
					{
						type: "rows",
						source: "movies",
						form: "images",
						rows: [
							{
								title: "Avatar: Fire and Ash",
								lead: "Dec 18, 2026",
								date: "2026-12-18",
								detail: "Sci-Fi",
								href: "https://www.imdb.com/title/tt1757678/",
								media: { src: "https://image.tmdb.org/t/p/w185/stub-avatar.jpg", ratio: 2 / 3 },
							},
						],
					},
				],
			},
			text: "AMC · next: Avatar: Fire and Ash (Dec 18, 2026, Sci-Fi): (https://www.imdb.com/title/tt1757678/)",
		});
		expect(grounded(o)).toEqual([]);
	});
	test("next, several booked: every booking the model reads, a row each on one card, the soonest first", async () => {
		const film = (name: string, date: string, day: string) => ({ name, date, day, genre: "Drama", imdb: null, poster: `https://image.tmdb.org/t/p/w185/${day}.jpg` });
		const films = [film("Hamnet", "2026-12-18", "Friday"), film("Marty Supreme", "2026-12-25", "Friday"), film("Sentimental Value", "2027-01-02", "Saturday")];
		const base = dataStub(TODAY);
		const rpc = { call: async (source: string, tool: string, input?: Record<string, unknown>) => (source === "amc" && tool === "upcoming" ? { films } : base.call(source, tool, input)) };
		const o = await REGISTRY.run(REGISTRY.call("movies", { verb: "now" }, TODAY)!, { load: memoryLoader(() => "", { rpc }), today: TODAY });
		expect(o.text).toBe("I'm booked to see Hamnet on Friday, Dec 18 next.");
		expect(JSON.parse(o.content).data.films.map((f: { name: string }) => f.name)).toEqual(["Hamnet", "Marty Supreme", "Sentimental Value"]);
		expect(o.widgets).toHaveLength(1);
		expect(frameOf(o.widgets[0]!)).toMatchObject({ title: "AMC · next", parts: [{ form: "images" }] });
		expect(rowsOf(o.widgets[0]!).map((r) => [r.title, r.lead])).toEqual([
			["Hamnet", "Dec 18, 2026"],
			["Marty Supreme", "Dec 25, 2026"],
			["Sentimental Value", "Jan 2, 2027"],
		]);
		expect(grounded(o)).toEqual([]);
	});
	test("recent: the latest three, newest first, a row each on one card; no theatre anywhere", async () => {
		const o = await run({ verb: "list", sort: "newest" });
		expect(o.calls).toEqual([{ source: "amc", tool: "recent", input: { limit: 3 } }]);
		// The cards show all three: the sentence names the last.
		expect(o.text).toBe("The last movie I saw was Hamnet on Tuesday, Dec 8.");
		expect(o.widgets).toHaveLength(1);
		expect(frameOf(o.widgets[0]!).title).toBe("AMC · seen");
		expect(rowsOf(o.widgets[0]!).map((r) => r.title)).toEqual(["Hamnet", "Wake Up Dead Man", "A Film Nobody Indexed"]);
		// No poster, no IMDb id, the "Other" bucket: none of them on the row.
		expect(rowsOf(o.widgets[0]!)[2]).toEqual({ title: "A Film Nobody Indexed", lead: "Nov 17, 2026", date: "2026-11-17" });
		expect(JSON.stringify([o.content, o.widgets])).not.toContain("Metreon");
		expect(grounded(o)).toEqual([]);
	});
	test("recent, limit 1: the last film", async () => {
		const o = await run({ verb: "list", sort: "newest", limit: 1 });
		expect(o.calls[0]!.input).toEqual({ limit: 1 });
		expect(o.text).toBe("The last movie I saw was Hamnet on Tuesday, Dec 8.");
		expect(rowsOf(o.widgets[0]!).map((r) => r.title)).toEqual(["Hamnet"]);
		expect(grounded(o)).toEqual([]);
	});
	test("recent, a number asked: that many, past the usual three", async () => {
		const o = await run({ verb: "list", sort: "newest", limit: 6 });
		expect(o.calls[0]!.input).toEqual({ limit: 6 });
		expect(rowsOf(o.widgets[0]!).map((r) => r.title)).toEqual(["Hamnet", "Wake Up Dead Man", "A Film Nobody Indexed", "Dune: Part Two", "Dune: Part Two", "Spider-Man: Across the Spider-Verse"]);
		expect(JSON.parse(o.content).data).toMatchObject({ total: 8, note: "total: his AMC visits in the whole log; films: only the latest 6 of them, the rest by year or month." });
		expect(grounded(o)).toEqual([]);
	});
	test("a month: its films, not the latest", async () => {
		const o = await run({ verb: "list", sort: "newest", month: "2024-03" });
		expect(o.calls).toEqual([{ source: "amc", tool: "recent", input: { limit: 10, from: "2024-03-01", to: "2024-03-31" } }]);
		expect(o.text).toBe("The last movie I saw in March 2024 was Dune: Part Two on Saturday, Mar 9.");
		expect(frameOf(o.widgets[0]!).title).toBe("AMC · seen in March 2024");
		expect(rowsOf(o.widgets[0]!).map((r) => r.lead)).toEqual(["Mar 9, 2024", "Mar 1, 2024"]);
		expect(JSON.parse(o.content).data).toMatchObject({ span: "in March 2024", total: 2, note: expect.stringMatching(/^total: his AMC visits in March 2024\. If he was asked about a day/) });
		expect(grounded(o)).toEqual([]);
		// A day as a reply says it, with or without its year.
		for (const day of ["March 9", "March 9, 2024", "Mar 9"]) expect(ungrounded(`I saw Dune: Part Two on ${day}.`, o.facts)).toEqual([]);
	});
	test("a year, and a period", async () => {
		expect((await run({ verb: "list", sort: "newest", year: 2023 })).text).toBe("The last movie I saw in 2023 was Spider-Man: Across the Spider-Verse on Saturday, Jun 3.");
		const o = await run({ verb: "list", sort: "newest", period: "last_month" });
		expect(o.calls[0]!.input).toEqual({ limit: 10, from: "2026-11-01", to: "2026-11-30" });
		expect(o.text).toBe("The last movie I saw last month was A Film Nobody Indexed on Tuesday, Nov 17.");
		// All time is the whole log: the usual three.
		expect((await run({ verb: "list", sort: "newest", period: "all_time" })).calls[0]!.input).toEqual({ limit: 3 });
	});
	test("rolling periods end yesterday, the log's last day; a span still running says yet", async () => {
		expect((await run({ verb: "list", sort: "newest", period: "last_7_days" })).calls[0]!.input).toEqual({ limit: 10, from: "2026-12-05", to: "2026-12-11" });
		const o = await run({ verb: "list", sort: "newest", period: "this_month" }, ["amc.recent"]);
		expect(o.text).toBe("I haven't seen a movie at AMC this month yet.");
		expect(JSON.parse(o.content).data.note).toContain("now(movies)");
	});
	test("the usual limit asked is the call without one", () => {
		const call = (input: Record<string, unknown>) => REGISTRY.call("movies", { verb: "list", sort: "newest", ...input }, TODAY);
		expect(call({ limit: 3 })).toEqual(call({}));
		expect(call({ month: "2026-10", limit: 10 })).toEqual(call({ month: "2026-10" }));
	});
	test("a span with no visit: no card, said of that span only", async () => {
		const o = await run({ verb: "list", sort: "newest", month: "2026-10" });
		expect(o.ok).toBe(true);
		expect(o.widgets).toEqual([]);
		expect(o.text).toBe("I didn't see a movie at AMC in October 2026.");
		expect(grounded(o)).toEqual([]);
	});
	test("nothing booked: no card, an honest sentence, and a note to offer the latest seen", async () => {
		const o = await run({ verb: "now" }, ["amc.upcoming"]);
		expect(o.ok).toBe(true);
		expect(o.widgets).toEqual([]);
		expect(o.text).toBe("I don't have any movies booked right now.");
		expect(JSON.parse(o.content).data.note).toContain("Nothing booked");
	});
	test("nothing seen yet: no card, an honest sentence", async () => {
		const o = await run({ verb: "list", sort: "newest" }, ["amc.recent"]);
		expect(o.ok).toBe(true);
		expect(o.widgets).toEqual([]);
		expect(o.text).toBe("My movie log has nothing in it yet.");
		expect(JSON.parse(o.content).data).toEqual({ when: "recent", films: [], note: "Nothing seen yet." });
	});
	test("no Data Worker: it can't reach it, no card", async () => {
		const call = REGISTRY.call("movies", { verb: "now" }, TODAY)!;
		const o = await REGISTRY.run(call, { load: memoryLoader(() => ""), today: TODAY });
		expect(o.ok).toBe(false);
		expect(o.text).toBe("I can't reach my movie log right now.");
		expect(o.widgets).toEqual([]);
	});
	test("no tool of its own (now, list, find), closed enums; a topic with its suggestion", async () => {
		expect(REGISTRY.tools(TODAY).find((t) => t.name === "movies")).toBeUndefined();
		for (const bad of [{ verb: "stats" }, { verb: "list", sort: "top" }, { verb: "list", sort: "newest", limit: 0 }, { verb: "list", sort: "newest", period: "today" }, { verb: "list", sort: "newest", month: "2027-01" }, { verb: "list", sort: "newest", year: 2027 }, { verb: "now", theatre: "x" }, { verb: "find", query: "" }, { verb: "find", query: "x".repeat(121) }, { when: "next" }])
			expect(REGISTRY.call("movies", bad, TODAY)).toBeNull();
		expect(REGISTRY.topical.map((c) => c.name)).toContain("movies");
		expect(REGISTRY.suggestion("what movie are you seeing next?", TODAY)).toEqual({ id: "movies.next", calls: [{ name: "movies", input: { verb: "now" } }] });
	});
});

describe("movies, film: have you seen it?", () => {
	const data = (o: Awaited<ReturnType<typeof run>>) => JSON.parse(o.content).data;
	test("seen once: its row, the day he saw it; no theatre", async () => {
		const o = await run({ verb: "find", query: "Hamnet" });
		expect(o.ok).toBe(true);
		expect(o.calls).toEqual([
			{ source: "amc", tool: "film", input: { name: "Hamnet" } },
			{ source: "amc", tool: "upcoming", input: {} },
		]);
		expect(o.text).toBe("Yes, I saw Hamnet at AMC on Dec 8.");
		expect(o.widgets).toHaveLength(1);
		expect(o.widgets[0]).toMatchObject({ kind: "card", data: { name: "amc", title: "AMC · seen", parts: [{ type: "rows", form: "images" }] } });
		expect(rowsOf(o.widgets[0]!)).toEqual([
			{
				title: "Hamnet",
				lead: "Dec 8, 2026",
				date: "2026-12-08",
				detail: "Drama",
				href: "https://www.imdb.com/title/tt14905854/",
				media: { src: "https://image.tmdb.org/t/p/w185/stub-hamnet.jpg", ratio: 2 / 3 },
			},
		]);
		expect(data(o)).toMatchObject({ when: "film", asked: "Hamnet", seen: { name: "Hamnet", date: "2026-12-08", times: 1 }, booked: null });
		expect(JSON.stringify([o.content, o.widgets])).not.toContain("Metreon");
		expect(grounded(o)).toEqual([]);
	});
	test("seen twice: the latest showing on the card, the count in its header and the words", async () => {
		const o = await run({ verb: "find", query: "dune" });
		expect(o.text).toBe("Yes, I've seen Dune: Part Two twice at AMC, most recently in Mar 2024.");
		expect(o.widgets.map((w) => frameOf(w).title)).toEqual(["AMC · seen twice"]);
		expect(rowsOf(o.widgets[0]!)).toEqual([
			{
				title: "Dune: Part Two",
				lead: "Mar 9, 2024",
				date: "2024-03-09",
				detail: "Sci-Fi",
				href: "https://www.imdb.com/title/tt15239678/",
				media: { src: "https://image.tmdb.org/t/p/w185/stub-dune-2.jpg", ratio: 2 / 3 },
			},
		]);
		expect(data(o).seen).toMatchObject({ times: 2, first: { date: "2024-03-01", day: "Friday" } });
		expect(grounded(o)).toEqual([]);
	});
	test("a fuzzy title: case, a leading The and a year aside", async () => {
		for (const film of ["THE WAKE UP DEAD MAN (2025)", "wake up dead man", "Wake Up Dead Man 2025"]) {
			const o = await run({ verb: "find", query: film });
			expect(rowsOf(o.widgets[0]!)[0]!.title).toBe("Wake Up Dead Man");
			expect(o.text).toBe("Yes, I saw Wake Up Dead Man at AMC on Dec 1.");
		}
	});
	test("a title several films share: the most recently seen, the others for the model", async () => {
		const o = await run({ verb: "find", query: "Spider-Man" });
		expect(o.calls.map((c) => c.input)).toEqual([{ name: "Spider-Man" }, {}, { name: "Spider-Man: Across the Spider-Verse" }]);
		expect(o.text).toBe("Yes, I saw Spider-Man: Across the Spider-Verse at AMC in Jun 2023.");
		expect(o.widgets).toHaveLength(1);
		expect(data(o).others).toEqual(["Spider-Man: No Way Home"]);
		expect(grounded(o)).toEqual([]);
	});
	test("not seen: no card, and never that he's never seen it, only not at the theater", async () => {
		const o = await run({ verb: "find", query: "Oppenheimer" });
		expect(o.ok).toBe(true);
		expect(o.widgets).toEqual([]);
		expect(o.text).toBe("I haven't seen Oppenheimer at the theater. My movie log only has my AMC visits.");
		expect(data(o)).toMatchObject({ when: "film", asked: "Oppenheimer", seen: null, booked: null });
		expect(data(o).note).toContain("never that he's never watched it");
		expect(grounded(o)).toEqual([]);
	});
	test("an empty log: not seen either", async () => {
		const o = await run({ verb: "find", query: "Hamnet" }, ["amc.film", "amc.upcoming"]);
		expect(o.widgets).toEqual([]);
		expect(o.text).toBe("I haven't seen Hamnet at the theater. My movie log only has my AMC visits.");
	});
	test("booked ahead, not seen yet: its booking's card", async () => {
		const o = await run({ verb: "find", query: "avatar fire and ash" });
		expect(o.text).toBe("Not yet, but I'm booked to see Avatar: Fire and Ash on Friday, Dec 18.");
		expect(o.widgets.map((w) => [frameOf(w).title, rowsOf(w)[0]!.title])).toEqual([["AMC · next", "Avatar: Fire and Ash"]]);
		expect(data(o)).toMatchObject({ seen: null, booked: { name: "Avatar: Fire and Ash", date: "2026-12-18" } });
		expect(grounded(o)).toEqual([]);
	});
	test("seen one film of a title and booked for another: both cards", async () => {
		const o = await run({ verb: "find", query: "Avatar" });
		expect(o.text).toBe("Yes, I saw Avatar: The Way of Water at AMC in Dec 2022, and I'm booked to see Avatar: Fire and Ash on Friday, Dec 18.");
		expect(o.widgets.map((w) => frameOf(w).title)).toEqual(["AMC · seen", "AMC · next"]);
		expect(grounded(o)).toEqual([]);
	});
	test("no title: it asks which", async () => {
		const o = await run({ verb: "find", query: "  " });
		expect(o.calls).toEqual([]);
		expect(o.text).toBe("Which movie?");
		expect(o.widgets).toEqual([]);
	});
	test("no Data Worker: it can't reach it", async () => {
		const call = REGISTRY.call("movies", { verb: "find", query: "Hamnet" }, TODAY)!;
		const o = await REGISTRY.run(call, { load: memoryLoader(() => ""), today: TODAY });
		expect(o.ok).toBe(false);
		expect(o.text).toBe("I can't reach my movie log right now.");
	});
});

describe("filmCard: the Data Worker's film as a card's data", () => {
	const base = { name: "Hamnet", date: "2026-12-08", day: "Tuesday", genre: "Drama", imdb: "tt14905854", poster: "https://image.tmdb.org/t/p/w185/x.jpg" };
	test("keeps an https poster and makes the IMDb id a link", () => {
		expect(filmCard(base)).toEqual({ name: "Hamnet", date: "2026-12-08", day: "Tuesday", genre: "Drama", poster: base.poster, href: "https://www.imdb.com/title/tt14905854/" });
	});
	test("drops a poster that isn't https, an id that isn't IMDb's, and Other", () => {
		for (const poster of ["http://image.tmdb.org/x.jpg", "javascript:alert(1)", "/t/p/w185/x.jpg", null, undefined])
			expect(filmCard({ ...base, poster }).poster).toBeUndefined();
		expect(filmCard({ ...base, imdb: "https://evil.example/" }).href).toBeUndefined();
		expect(filmCard({ ...base, genre: "Other" }).genre).toBeUndefined();
	});
});
