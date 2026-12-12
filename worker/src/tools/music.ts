// The music capability: what Tristan is playing on Spotify, read from the
// same live feed the homepage's now-playing card opens
// (src/widgets/now-playing/config.ts). The feed is server-sent events; each
// message is a JSON snapshot of the player. The tool takes the first one and
// hangs up.

export const SPOTIFY_SSE_URL = "https://spotify-stream-player-j2yxapx3oa-uk.a.run.app/";

export interface NowPlaying {
	/** Whether a track is playing right now. */
	playing: boolean;
	track: string;
	artists: string;
	album?: string;
	url?: string;
	/** Milliseconds into the track, and its length. */
	progress?: number;
	duration?: number;
}

/** One feed message into NowPlaying; null when it carries no track.
 *  The field names are the ones @tristimb/spotify-stream-player reads. */
export function parseNowPlaying(data: string): NowPlaying | null {
	let m: Record<string, unknown>;
	try {
		m = JSON.parse(data);
	} catch {
		return null;
	}
	const track = typeof m.track === "string" ? m.track.trim() : "";
	if (!track) return null;
	const a = m.artists;
	const artists = Array.isArray(a)
		? a.map((x) => (typeof x === "string" ? x : typeof x === "object" && x && "name" in x ? String(x.name) : "")).filter(Boolean).join(", ")
		: typeof a === "string"
			? a
			: "";
	const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
	return {
		playing: m.playing === true && m.destroy !== true,
		track,
		artists,
		...(typeof m.album === "string" && m.album ? { album: m.album } : {}),
		...(typeof m.url === "string" && /^https:\/\//.test(m.url) ? { url: m.url } : {}),
		...(num(m.progress) !== undefined ? { progress: num(m.progress) } : {}),
		...(num(m.duration) !== undefined ? { duration: num(m.duration) } : {}),
	};
}

/** The `data:` payload of the first complete event in an SSE text, if any. */
export function firstEventData(text: string): string | null {
	const end = text.search(/\r?\n\r?\n/);
	if (end < 0) return null;
	const data = text
		.slice(0, end)
		.split(/\r?\n/)
		.filter((l) => l.startsWith("data:"))
		.map((l) => l.slice(5).replace(/^ /, ""))
		.join("\n");
	return data.trim() ? data : null;
}

/** Opens the feed with fetch, reads until the first message with a track,
 *  and hangs up. Null if the feed doesn't answer within `timeoutMs`. */
export async function readNowPlaying(
	fetchImpl: typeof fetch = fetch,
	url = SPOTIFY_SSE_URL,
	timeoutMs = 5000,
): Promise<NowPlaying | null> {
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		const res = await fetchImpl(url, { headers: { accept: "text/event-stream" }, signal: ctrl.signal });
		if (!res.ok || !res.body) return null;
		const reader = res.body.getReader();
		const dec = new TextDecoder();
		let buf = "";
		for (;;) {
			const { done, value } = await reader.read();
			if (value) buf += dec.decode(value, { stream: true });
			let data: string | null;
			while ((data = firstEventData(buf)) !== null || /\r?\n\r?\n/.test(buf)) {
				const cut = buf.search(/\r?\n\r?\n/);
				buf = buf.slice(cut).replace(/^\r?\n\r?\n/, "");
				const np = data ? parseNowPlaying(data) : null;
				if (np) return np;
			}
			if (done) return null;
		}
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
		ctrl.abort();
	}
}
