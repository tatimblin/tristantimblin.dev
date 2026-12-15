// What Tristan is playing on Spotify (src/sources/spotify.ts: the Data
// Worker's music `now`, else the live feed). An answer with no track is
// `none`; null only when nothing answered (the load threw). The card is a
// track@1 with the track's progress, which the page moves on and keeps live;
// the model reads the names only.

import { z } from "zod";
import { defineCapability, none, type None } from "../core/capability";
import { isHttpsUrl } from "@whois/chat-protocol/url";
import { spotify, type NowPlaying } from "../sources/spotify";
import { track } from "@whois/chat-protocol/cards";
import { isAlbumArt } from "@whois/chat-protocol/cards/track";

function nowPlayingText(np: NowPlaying | null): string {
	if (!np) return "I can't hear my music right now: the Spotify feed didn't answer.";
	const by = np.artists ? ` by ${np.artists}` : "";
	return np.playing
		? `Right now I'm listening to ${np.track}${by}.`
		: `Nothing's playing right now. The last thing I played was ${np.track}${by}.`;
}

export const nowPlaying = defineCapability({
	name: "now_playing",
	topic: "what he's listening to",
	hint: "what I'm playing on Spotify",
	description: "What Tristan is playing on Spotify right now, or the last thing he played.",
	input: z.object({}).strict(),
	// Track, artist and album names come from Spotify, not from Tristan.
	trust: "third-party",
	sources: [spotify],
	run: async (_, ctx): Promise<NowPlaying | None> =>
		(await ctx.load(spotify)) ?? none("Spotify isn't showing anything I've played right now.", "No card: the Spotify feed answered with no track. Say so; never name a song."),
	// Not the progress: a position read seconds ago isn't a fact to repeat.
	toModel: (np) =>
		np && "none" in np ? { note: np.note } : np && { playing: np.playing, track: np.track, artists: np.artists, ...(np.album ? { album: np.album } : {}), ...(np.url ? { url: np.url } : {}) },
	facts: (np) => (!np ? [] : [np.track, np.artists, ...(np.album ? [np.album] : []), ...(np.url ? [np.url] : [])]),
	toText: (np) => nowPlayingText(np),
	toWidget: (np) =>
		np
			? track.make({
					name: "spotify",
					title: np.playing ? "spotify · now playing" : "spotify · last played",
					track: np.track,
					...(np.artists ? { artists: np.artists } : {}),
					...(np.album ? { album: np.album } : {}),
					...(isHttpsUrl(np.url) ? { href: np.url } : {}),
					...(isAlbumArt(np.art) ? { art: np.art } : {}),
					playing: np.playing,
					...(np.progressMs !== undefined && np.at ? { progressMs: np.progressMs, at: np.at } : {}),
					...(np.durationMs ? { durationMs: np.durationMs } : {}),
				})
			: null,
	suggestions: [{ id: "music.now", label: "what are you listening to?", input: {} }],
	next: ["rides.lifetime", "profile.work"],
});
