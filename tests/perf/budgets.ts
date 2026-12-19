/**
 * THE HOMEPAGE'S PERFORMANCE BUDGETS, in one place.
 *
 * Every number the perf project (tests/perf/*.spec.ts) holds the page to. They
 * are COUNTS and STRUCTURE (how many contexts, requests, chunks, nodes, frame
 * callbacks, layouts), never wall-clock milliseconds, so they hold the same on
 * a laptop GPU and on CI's software renderer (SwiftShader). The one timing
 * budget, the long task during a scroll, measures script time only (see
 * scroll.spec.ts for why that is stable).
 *
 * TO CHANGE ONE: change it here, in the same commit as the change that needs
 * it, and say why in the commit. A budget is raised deliberately or not at all
 * — never to make a red build green. Run `PERF_LOG=1 bun run test --project=perf`
 * to print every observed value next to its budget (theme/design-system/src/
 * lib/WIDGETS.md, "Performance budgets").
 */

/** Cumulative layout shift over a load and a scroll through every card. */
export const CLS = 0.01;

/** WebGL contexts once the page has loaded (the halftones): the videos card's,
 *  at either width (<Deferred> builds only the card's variant for the width),
 *  and on a phone the opener's clip above "tristan". */
export const WEBGL = { desktop: 1, mobile: 2 };

/** Videos fetched from the media bucket in the load window (ENGINE_WINDOW_MS,
 *  below), before any scroll: the videos card's first clip, plus one
 *  <link rel=prefetch> for its next (its crossfade needs it decoded on time),
 *  and on a phone the opener's clip. */
export const MEDIA_REQUESTS = { desktop: 2, mobile: 3 };

/** Script files fetched in the load window, before the first scroll, and
 *  which widget chunks may be among them: `eager` (videos), `idle` (now playing) and `near` cards within a
 *  screen of the first viewport. Every other card's chunk waits for the scroll.
 *  `files` is exact today: the page's 12 shared scripts, those widgets'
 *  chunks, and the shared chunks they import (Volo's faces and keys, and
 *  hevy-figure, the muscle figure's map the hevy card shares with /chat). With
 *  the copy moved to /about, the whole desktop grid sits within a screen of the
 *  first viewport even below the full-screen opener, so every card loads. */
export const JS_BEFORE_SCROLL = {
	desktop: {
		files: 27,
		widgets: ["amc", "bike-stats", "cursive", "github", "hevy", "now-playing", "readers", "videos", "volo"],
	},
	// The cursive card (its chunk and the agent's bundle) sits within that screen
	// on a phone too, below the full-screen opener.
	mobile: { files: 23, widgets: ["bike-stats", "cursive", "now-playing", "videos", "volo"] },
};

/** DOM elements once every card has mounted (light DOM; a shadow root's are
 *  the element's own): the page, and each card. Three grow with the data, not
 *  the code — Volo by a few nodes a game of the current season, the A-List by
 *  one tick a film, GitHub by six nodes for each upstream PR day the comb
 *  links — and carry the headroom for it. */
export const DOM = {
	// ~895 measured (2026-12-15), plus every card's headroom to its own line.
	total: 1200,
	widget: {
		videos: 64,
		"now-playing": 12,
		// 152 measured (2026-12-15): only the current season's linescore is
		// rendered (637 when all eleven were); room for a longer season and
		// the next season's band.
		volo: 180,
		"bike-stats": 82,
		cursive: 30,
		// ~34 for the comb, label and fills, plus 6 a linked upstream PR day
		// (3 on 2026-12-12); room for 20 such days.
		github: 40 + 6 * 20,
		hevy: 92,
		readers: 160,
		amc: 260,
	} as Record<string, number>,
};

/** Each widget chunk's size, gzipped, in bytes (dist/_astro/widget-<name>.*.js),
 *  ~15% over what it is. */
export const WIDGET_GZIP = {
	amc: 7500,
	"bike-stats": 2000,
	cursive: 1300,
	github: 5000, // 2026-12-05: 4356, with the day's project (headlines, hit-testing every day, the label's keys) and the replay's scatter
	hevy: 2250,
	"now-playing": 7100,
	readers: 1300,
	videos: 1900,
	volo: 1500, // 2026-12-15: 1306, building a picked season's linescore from JSON (was 647, every season server-rendered)
} as Record<string, number>;
/** A new widget's chunk, until it is given its own line above. */
export const WIDGET_GZIP_DEFAULT = 4000;

/** /chat's scripts, gzipped, in bytes: every chunk its page can load (its
 *  scripts and what they import, dynamic imports included), ~15% over what
 *  it is. 2026-12-18: 41,892 with the model-picked theme card, editable
 *  in place, and its contrast math (#255). 2026-12-16: 36,292 (9 files) with lifting's series, body and
 *  calendar cards and the shared hevy-figure (+3,003 on 33,289, which music
 *  history had grown it to); before that 29,832, @whois/chat-protocol on zod/mini (from
 *  40,662, after the emoji steps went, 42,362, and p10k came down to two
 *  looks). 2026-12-15: 43,305 (7 files), after the session and set_theme
 *  (39,753), the emoji steps and one-scrollback prompt (41,379) and the
 *  p10k config (43,305). 2026-12-13: 35,619 (6 files), from 78,470 (8)
 *  before the page stopped bundling its own engine (the registry, the
 *  datasets, the core). */
export const CHAT_JS_GZIP = 48200;

/** CDP LayoutCount / RecalcStyleCount: 1.5x the most seen across runs.
 *  `load`: navigation to ENGINE_WINDOW_MS. `scroll`: one scripted pass (30
 *  wheel ticks on desktop, 4 touch flings on a phone, then 800ms). */
export const ENGINE_WINDOW_MS = 6000;
export const ENGINE = {
	// Most seen (2026-10-31, 12 runs): load 70/141 desktop, 73/172 phone;
	// scroll 28/292 desktop, 22/185 phone. Phone scroll re-measured
	// 2026-12-04 with the Hevy card (each card's reveal adds style work as
	// it scrolls in): 31/295 on CI.
	load: { desktop: { layouts: 105, styles: 212 }, mobile: { layouts: 110, styles: 258 } },
	// 2026-12-05: the GitHub card's label steps through the fortnight's
	// projects as its replay plays in this pass. Text-only writes, quick
	// beats merged: 24 / 37 most seen (20 / 32 without the steps), inside
	// the budgets as they were.
	// 2026-12-13: a real AMC booking (the nightly's first since the card
	// learned them) gives the AMC card's fan its booked disc and NOW mark as
	// it scrolls in: phone layouts 58-60 (47 with no booking, same build).
	scroll: { desktop: { layouts: 42, styles: 438 }, mobile: { layouts: 70, styles: 443 } },
};

/** Longest script time inside one animation frame during the wheel pass (ms). */
export const SCROLL_SCRIPT_MS = 50;

/**
 * Non-passive (scroll-blocking) wheel/touch listeners allowed. Each is matched
 * on the target's description and the event type, with the reason it must block.
 */
export const BLOCKING_LISTENERS: Array<{ target: RegExp; type: string; why: string }> = [
	{
		target: /^div\.wx-amc-fan\b/,
		type: "wheel",
		why:
			"The A-List fan scrubs on a HORIZONTAL wheel and must preventDefault it (or a trackpad swipe " +
			"navigates back). Scoped to the fan's own box, and vertical wheels return at once; " +
			"src/2026/widgets/amc/fan.ts.",
	},
];
