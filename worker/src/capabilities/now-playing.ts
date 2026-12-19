// What Tristan is playing on Spotify, from the live feed
// (src/sources/spotify.ts). An answer with no track is `none`; null only
// when nothing answered (the load threw). The reading is already the track@1
// card's data, with the track's progress, which the page moves on and keeps
// live; the model reads the names only.
//
// Beside the feed, the scrobbler's history of the track (src/sources/music.ts
// `history`): its plays, when he first heard it, its artist's rank this
// year. Given HISTORY_MS after the feed answers; late or failed, the card
// goes without the line. Never blocks the card.

import { z } from "zod";
import { defineCapability, none, type None, type ToolContext } from "../core/capability";
import { spotify, type NowPlaying } from "../sources/spotify";
import { musicHistory } from "../sources/music";
import { ordinal, track, type TrackHistory } from "@whois/chat-protocol/cards/track";
import { longDate } from "@whois/chat-protocol/format";

/** How long the history may take once the feed has answered. */
export const HISTORY_MS = 1500;

/** A Spotify track link's id: what the history matches first. */
const trackId = (href?: string) => href?.match(/^https:\/\/open\.spotify\.com\/track\/([0-9A-Za-z]{10,30})(?:[/?#]|$)/)?.[1];

/** The scrobbler's history of the reading's track (one RPC) as the card's line, or
 *  undefined when it has none, is late or fails. `plays` counts this play:
 *  the scrobbler records a play once it ends, so a track playing now is one
 *  more than it holds. While the history starts this year, `since` says
 *  from when it counts. */
export async function trackHistory(np: NowPlaying, ctx: Pick<ToolContext, "load" | "today">, ms = HISTORY_MS): Promise<TrackHistory | undefined> {
	// The first credited artist: the feed joins them with ", ".
	const artist = np.artists?.split(", ")[0];
	if (!artist) return undefined;
	const id = trackId(np.href);
	const read = ctx.load(musicHistory, { ...(id ? { track_id: id } : {}), track: np.track, artist });
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), ms)));
	try {
		const h = await Promise.race([read, late]);
		if (!h?.track) return undefined;
		const plays = h.track.plays + (np.playing ? 1 : 0);
		if (plays < 1) return undefined;
		// A history that starts this year can't say when he first heard it. An
		// older scrobbler doesn't say where it starts: no "since", then.
		const partial = !!h.since && h.since > `${ctx.today.slice(0, 4)}-01-01`;
		return {
			plays,
			...(partial ? { since: h.since! } : { firstHeard: h.track.first_day }),
			...(h.artist?.rank_year ? { artistRank: h.artist.rank_year, year: h.artist.year } : {}),
		};
	} catch {
		return undefined;
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

/** The reading, and its history when it came in time. */
type Reading = NowPlaying & { history?: TrackHistory };

/** ", my 42nd play of it", ", my 2nd play of it since December 12, 2026". */
const historyClause = (h?: TrackHistory) => (h ? `, my ${ordinal(h.plays)} play of it${h.since ? ` since ${longDate(h.since)}` : ""}` : "");

function nowPlayingText(np: Reading | null): string {
	if (!np) return "I can't hear my music right now: the Spotify feed didn't answer.";
	const by = np.artists ? ` by ${np.artists}` : "";
	return np.playing
		? `Right now I'm listening to ${np.track}${by}${historyClause(np.history)}.`
		: `Nothing's playing right now. The last thing I played was ${np.track}${by}${historyClause(np.history)}.`;
}

export const nowPlaying = defineCapability({
	name: "now_playing",
	topic: "what he's listening to",
	hint: "what I'm playing on Spotify",
	tree: { name: "music", emoji: "🎧", brief: "Spotify: now playing, top artists" },
	description: "What Tristan is playing on Spotify right now, or the last thing he played.",
	input: z.object({}).strict(),
	// Its one view is `now(music)`.
	tool: false,
	verbs: { now: { answers: "what he's playing on Spotify right now, or the last thing he played", example: "what are you listening to?", in: () => ({}), out: () => ({}) } },
	// Track, artist and album names come from Spotify, not from Tristan.
	trust: "third-party",
	sources: [spotify, musicHistory],
	run: async (_, ctx): Promise<Reading | None> => {
		const np = await ctx.load(spotify);
		if (!np) return none("Spotify isn't showing anything I've played right now.", "No card: the Spotify feed answered with no track.");
		const history = await trackHistory(np, ctx);
		return history ? { ...np, history } : np;
	},
	// Not the progress: a position read seconds ago isn't a fact to repeat.
	toModel: (np) =>
		np && "none" in np
			? { note: np.note }
			: np && { playing: np.playing, track: np.track, artists: np.artists, album: np.album, url: np.href, ...(np.history ? { history: np.history } : {}) },
	facts: (np) => {
		if (!np) return [];
		const h = np.history;
		const history = h ? [h.plays, ordinal(h.plays), h.firstHeard, h.artistRank, h.year, h.since] : [];
		return [np.track, np.artists, np.album, np.href, ...history].filter((f): f is string | number => f !== undefined && f !== "");
	},
	toText: (np) => nowPlayingText(np),
	toWidget: (np) => (np ? track.make({ ...np, name: "spotify", title: np.playing ? "spotify · now playing" : "spotify · last played" }) : null),
	suggestions: [{ id: "music.now", label: "what are you listening to?", input: {} }],
	next: ["rides.lifetime", "profile.work"],
});
