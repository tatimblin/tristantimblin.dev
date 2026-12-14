// What Tristan is playing on Spotify, from the live feed (src/sources/music.ts).

import { z } from "zod";
import { defineCapability } from "../core/capability";
import { isHttpsUrl } from "@whois/chat-protocol/url";
import { spotify, type NowPlaying } from "../sources/music";
import { stat } from "@whois/chat-protocol/cards";

export function musicText(np: NowPlaying | null): string {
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
	run: (_, ctx) => ctx.load(spotify),
	toModel: (np) => np,
	facts: (np) => (np ? [np.track, np.artists, ...(np.album ? [np.album] : []), ...(np.url ? [np.url] : [])] : []),
	toText: (np) => musicText(np),
	toWidget: (np) =>
		np
			? stat.make({
					name: "music",
					title: np.playing ? "spotify · now playing" : "spotify · last played",
					display: np.track,
					...(np.artists || np.album ? { caption: [np.artists, np.album].filter(Boolean).join(" · ") } : {}),
					...(isHttpsUrl(np.url) ? { href: np.url } : {}),
				})
			: null,
	suggestions: [{ id: "music.now", label: "what are you listening to?", input: {} }],
	next: ["bike.lifetime", "profile.work"],
});
