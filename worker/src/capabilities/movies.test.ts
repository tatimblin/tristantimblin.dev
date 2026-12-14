import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { ungrounded } from "../ai/grounding";
import { memoryLoader } from "../core/source";
import { filmCard } from "./movies";
import { testLoader } from "../../test-support/data-stub";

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
	test("next: the booking, one film card with its poster and IMDb page", async () => {
		const o = await run({ when: "next" });
		expect(o.ok).toBe(true);
		expect(o.calls).toEqual([{ source: "amc", tool: "upcoming", input: {} }]);
		expect(o.text).toBe("I'm booked to see Avatar: Fire and Ash on Friday, Dec 18.");
		expect(o.widgets).toHaveLength(1);
		expect(o.widgets[0]).toMatchObject({
			kind: "film",
			v: 1,
			data: {
				name: "amc",
				title: "AMC · next",
				film: "Avatar: Fire and Ash",
				when: "upcoming",
				date: "2026-12-18",
				day: "Friday",
				genre: "Sci-Fi",
				poster: "https://image.tmdb.org/t/p/w185/stub-avatar.jpg",
				href: "https://www.imdb.com/title/tt1757678/",
			},
			text: "Avatar: Fire and Ash: booked for Friday, December 18, 2026 (Sci-Fi)",
		});
		expect(grounded(o)).toEqual([]);
	});
	test("recent: the latest three, newest first, a card each; no theatre anywhere", async () => {
		const o = await run({ when: "recent" });
		expect(o.calls).toEqual([{ source: "amc", tool: "recent", input: { limit: 3 } }]);
		expect(o.text).toBe("Lately I've seen Hamnet on Tuesday, Dec 8, Wake Up Dead Man on Tuesday, Dec 1 and A Film Nobody Indexed on Tuesday, Nov 17.");
		expect(o.widgets.map((w) => [w.kind, (w.data as { title: string }).title, (w.data as { film: string }).film, (w.data as { when: string }).when])).toEqual([
			["film", "AMC · seen", "Hamnet", "seen"],
			["film", "AMC · seen", "Wake Up Dead Man", "seen"],
			["film", "AMC · seen", "A Film Nobody Indexed", "seen"],
		]);
		// No poster, no IMDb id, the "Other" bucket: none of them on the card.
		expect(o.widgets[2]!.data).toEqual({ name: "amc", title: "AMC · seen", film: "A Film Nobody Indexed", when: "seen", date: "2026-11-17", day: "Tuesday" });
		expect(JSON.stringify([o.content, o.widgets])).not.toContain("Metreon");
		expect(grounded(o)).toEqual([]);
	});
	test("recent, limit 1: the last film", async () => {
		const o = await run({ when: "recent", limit: 1 });
		expect(o.calls[0]!.input).toEqual({ limit: 1 });
		expect(o.text).toBe("The last movie I saw was Hamnet on Tuesday, Dec 8.");
		expect(o.widgets).toHaveLength(1);
		expect(grounded(o)).toEqual([]);
	});
	test("nothing booked: no card, an honest sentence, and a note to offer the latest seen", async () => {
		const o = await run({ when: "next" }, ["amc.upcoming"]);
		expect(o.ok).toBe(true);
		expect(o.widgets).toEqual([]);
		expect(o.text).toBe("I don't have any movies booked right now.");
		expect(JSON.parse(o.content).data.note).toContain("Nothing booked");
	});
	test("nothing seen yet: no card, an honest sentence", async () => {
		const o = await run({ when: "recent" }, ["amc.recent"]);
		expect(o.ok).toBe(true);
		expect(o.widgets).toEqual([]);
		expect(o.text).toBe("My movie log has nothing in it yet.");
		expect(JSON.parse(o.content).data).toEqual({ when: "recent", films: [], note: "Nothing seen yet: say so plainly, never guess a film." });
	});
	test("no Data Worker: it can't reach it, no card", async () => {
		const call = REGISTRY.call("movies", { when: "next" }, TODAY)!;
		const o = await REGISTRY.run(call, { load: memoryLoader(() => ""), today: TODAY });
		expect(o.ok).toBe(false);
		expect(o.text).toBe("I can't reach my movie log right now.");
		expect(o.widgets).toEqual([]);
	});
	test("a strict tool, closed enums, a limit of 1 to 3; a topic with its suggestion", () => {
		const def = REGISTRY.tools(TODAY).find((t) => t.name === "movies")!;
		expect(def.input_schema).toMatchObject({ required: ["when", "limit"], additionalProperties: false });
		for (const bad of [{ when: "soon" }, { when: "next", limit: 4 }, { when: "next", limit: 0 }, { when: "recent", theatre: "x" }]) expect(REGISTRY.call("movies", bad, TODAY)).toBeNull();
		expect(REGISTRY.topical.map((c) => c.name)).toContain("movies");
		expect(REGISTRY.suggestion("what movie are you seeing next?", TODAY)).toEqual({ id: "movies.next", calls: [{ name: "movies", input: { when: "next", limit: 3 } }] });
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
