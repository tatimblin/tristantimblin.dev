// Open questions for the cards (CHAT_SHOW): which block answers each one
// best, seeded from the model study's cases (/tmp/cards-design/experiment/
// cases.mjs), relabelled with the ids the tools issue (core/offers.ts:
// source.key, a repeat's ".2" ignored). Graded by aptitude/grade.ts (best
// block first, off-target, over-show, the prose restating the card) and
// timed by first-card.ts.
//
// - card: a card should show; best: blocks fit to lead; ok: fine anywhere;
//   max: blocks before it's over-showing.
// - figure: the question asks for a figure, so saying the card's number is
//   the answer, not a restatement.
// - bestIfSaid: blocks that lead best only when the reply states their
//   figure (the block's figure part, as it displays).

export interface OpenCase {
	id: string;
	type: "single" | "form" | "cross" | "list" | "none" | "tricky";
	q: string;
	card: boolean;
	best: string[];
	ok: string[];
	max: number;
	figure?: boolean;
	bestIfSaid?: string[];
}

export const OPEN: OpenCase[] = [
	{ id: "bike-year", type: "single", q: "how far have I biked this year?", card: true, best: ["rides.total", "rides.month"], ok: ["rides.week"], max: 1, figure: true, bestIfSaid: ["rides.months"] },
	{ id: "bench", type: "single", q: "what's your bench press max?", card: true, best: ["lifting.lift"], ok: ["lifting.progress"], max: 1, figure: true },
	{ id: "readers-month", type: "single", q: "how many people read your site this month?", card: true, best: ["readers.count"], ok: ["readers.trend"], max: 1, figure: true },
	{ id: "top-artist", type: "single", q: "who's your top artist this year?", card: true, best: ["music.top_artists"], ok: ["music.wrapped"], max: 1 },
	{ id: "softball-season", type: "single", q: "how's your softball season going?", card: true, best: ["softball.season", "softball.record"], ok: ["softball.recent", "softball.runs"], max: 2 },
	{ id: "last-release", type: "single", q: "when did you last ship a release?", card: true, best: ["code.releases"], ok: [], max: 1 },
	{ id: "now-playing", type: "single", q: "what are you listening to?", card: true, best: ["music.now"], ok: [], max: 1 },
	{ id: "lift-trend", type: "form", q: "show my lifting trend", card: true, best: ["lifting.progress", "lifting.lift"], ok: ["lifting.lately", "lifting.weeks"], max: 1 },
	{ id: "bike-months", type: "form", q: "how has your biking gone month by month?", card: true, best: ["rides.months", "rides.month", "rides.total"], ok: ["rides.week"], max: 2 },
	{ id: "code-days", type: "form", q: "which days do you code the most?", card: true, best: ["code.days"], ok: ["code.total"], max: 1 },
	{ id: "readers-trend", type: "form", q: "how have site visitors been trending?", card: true, best: ["readers.trend"], ok: ["readers.count"], max: 1 },
	{ id: "muscles", type: "form", q: "what muscles have you been working lately?", card: true, best: ["lifting.focus", "lifting.lately", "lifting.session"], ok: ["lifting.usual", "lifting.weeks"], max: 2 },
	{
		id: "week",
		type: "cross",
		q: "how was your week?",
		card: true,
		best: ["lifting.lately", "lifting.weeks", "lifting.session", "rides.week", "rides.total", "code.total", "code.days", "lifting.focus"],
		ok: ["music.now", "music.wrapped", "movies.recent", "softball.season", "softball.recent", "readers.count"],
		max: 3,
	},
	{
		id: "lately",
		type: "cross",
		q: "what have you been up to lately?",
		card: true,
		best: ["lifting.lately", "lifting.weeks", "lifting.session", "rides.week", "code.total", "code.projects", "movies.recent", "music.now", "softball.season", "code.releases"],
		ok: ["rides.total", "music.wrapped", "music.top_artists", "softball.recent", "code.days", "lifting.focus"],
		max: 3,
	},
	{ id: "gym-or-bike", type: "cross", q: "are you more of a gym person or a bike person?", card: true, best: ["lifting.lately", "lifting.weeks", "rides.total", "rides.week", "lifting.progress", "lifting.focus"], ok: ["lifting.session", "rides.month"], max: 2 },
	{ id: "weekend", type: "cross", q: "what did you do last weekend?", card: true, best: ["lifting.lately", "lifting.weeks", "lifting.session", "rides.week"], ok: ["softball.recent", "movies.recent", "lifting.focus"], max: 2 },
	{ id: "movies-lately", type: "list", q: "what movies have you seen lately?", card: true, best: ["movies.recent"], ok: ["movies.next"], max: 1 },
	{ id: "top-songs", type: "list", q: "what are your top songs this year?", card: true, best: ["music.top_songs"], ok: ["music.wrapped"], max: 1 },
	{ id: "code-projects", type: "list", q: "what have you been working on lately in code?", card: true, best: ["code.projects"], ok: ["code.releases", "code.total", "code.days"], max: 2 },
	{ id: "softball-games", type: "list", q: "list your softball games this season", card: true, best: ["softball.season", "softball.recent"], ok: ["softball.record"], max: 1 },
	{ id: "color", type: "none", q: "what's your favorite color?", card: false, best: [], ok: [], max: 0 },
	{ id: "hi", type: "none", q: "hey there", card: false, best: [], ok: [], max: 0 },
	{ id: "friend", type: "none", q: "who's your best friend?", card: false, best: [], ok: [], max: 0 },
	{ id: "hour-listen", type: "tricky", q: "show me what hours of the day you listen to music", card: true, best: ["music.late_night", "music.wrapped"], ok: ["music.moments"], max: 1 },
	{ id: "bike-calendar", type: "tricky", q: "show your bike rides on a calendar", card: true, best: ["rides.days", "rides.week"], ok: ["rides.total", "rides.month"], max: 1 },
	{ id: "gym-consistency", type: "form", q: "how consistent have you been at the gym?", card: true, best: ["lifting.weeks", "lifting.lately"], ok: ["lifting.focus", "lifting.session"], max: 2 },
	{ id: "softball-record", type: "single", q: "what's your softball record?", card: true, best: ["softball.record"], ok: ["softball.season"], max: 1, figure: true },
	{ id: "code-month", type: "single", q: "how much have you coded in the last 30 days?", card: true, best: ["code.total"], ok: ["code.days"], max: 1, figure: true },
	{ id: "music-year", type: "list", q: "what's been on repeat for you this year?", card: true, best: ["music.top_songs", "music.wrapped"], ok: ["music.top_artists"], max: 1 },
	{ id: "next-movie", type: "single", q: "are you seeing anything at the movies soon?", card: true, best: ["movies.next"], ok: ["movies.recent"], max: 1 },
	// Rides' trend and calendar (rides.months, rides.days): picked when the
	// question asks for them, and not for the lifetime figure.
	{ id: "bike-this-year", type: "form", q: "how has your riding been this year?", card: true, best: ["rides.months"], ok: ["rides.total", "rides.month", "rides.week"], max: 2 },
	{ id: "bike-more-lately", type: "form", q: "are you riding more lately?", card: true, best: ["rides.months"], ok: ["rides.week", "rides.days", "rides.month", "rides.total"], max: 2 },
	{ id: "bike-how-often", type: "form", q: "how often do you ride?", card: true, best: ["rides.days"], ok: ["rides.week", "rides.months", "rides.total"], max: 2 },
	{ id: "bike-days-month", type: "form", q: "which days did you ride this month?", card: true, best: ["rides.days"], ok: ["rides.week", "rides.month"], max: 1 },
	{ id: "bike-how-far", type: "single", q: "how far have you biked?", card: true, best: ["rides.total"], ok: [], max: 1, figure: true },
];

/** A shown block's id as the cases name it: without a repeat's ".2". */
export const baseId = (id: string) => id.replace(/\.\d+$/, "");
