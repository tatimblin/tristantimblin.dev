// What Tristan is playing on Spotify, from the live feed (src/sources/spotify.ts).
// A feed that answers with no track is `none`; null only when it didn't
// answer (the load threw).

import { z } from "zod";
import { defineCapability, none, type None } from "../core/capability";
import { isHttpsUrl } from "@whois/chat-protocol/url";
import { spotify, type NowPlaying } from "../sources/spotify";
import { stat } from "@whois/chat-protocol/cards";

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
	emoji: { key: "🎧", mood: "🎧🎶", word: "now", asks: { "": "what are you listening to?" } },
	sources: [spotify],
	run: async (_, ctx): Promise<NowPlaying | None> =>
		(await ctx.load(spotify)) ?? none("Spotify isn't showing anything I've played right now.", "No card: the Spotify feed answered with no track. Say so; never name a song."),
	toModel: (np) => (np && "none" in np ? { note: np.note } : np),
	facts: (np) => (!np ? [] : [np.track, np.artists, ...(np.album ? [np.album] : []), ...(np.url ? [np.url] : [])]),
	toText: (np) => nowPlayingText(np),
	toWidget: (np) =>
		np
			? stat.make({
					name: "spotify",
					title: np.playing ? "spotify · now playing" : "spotify · last played",
					display: np.track,
					...(np.artists || np.album ? { caption: [np.artists, np.album].filter(Boolean).join(" · ") } : {}),
					...(isHttpsUrl(np.url) ? { href: np.url } : {}),
				})
			: null,
	suggestions: [{ id: "music.now", label: "what are you listening to?", input: {} }],
	next: ["rides.lifetime", "profile.work"],
});
