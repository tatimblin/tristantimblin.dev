// ListenBrainz, where Tristan's Spotify plays are recorded
// (listenbrainz.org/user/<user>). Its listens are public; the user token only
// raises the rate limit.
//
// `/listens?min_ts=T&count=N` answers the N listens just after T, newest
// first, so paging forward is: take a page, move T to its newest listen,
// repeat until a page comes back short.

export const API = "https://api.listenbrainz.org/1";
/** The most listens one request may ask for. */
export const PAGE = 1000;

export interface Listen {
	/** Unix seconds. */
	at: number;
	artist: string;
	/** MusicBrainz id of the first credited artist, when ListenBrainz matched it. */
	artistId?: string;
	track: string;
	trackId?: string;
	album?: string;
	albumId?: string;
}

export interface Page {
	listens: Listen[];
	/** The newest listened_at in the page, unreadable listens included, so a
	 *  cursor always moves past them; null for an empty page. */
	newest: number | null;
	/** Listens in the page, unreadable ones included. */
	seen: number;
	/** Whether the page was full, so more may follow. */
	full: boolean;
}

export interface Client {
	/** All listens ListenBrainz holds for the user. */
	count(): Promise<number>;
	/** Up to PAGE listens after `minTs`, oldest first. */
	after(minTs: number): Promise<Page>;
}

/** One raw listen into a Listen; null when it has no artist or track. */
export function toListen(raw: unknown): Listen | null {
	if (!raw || typeof raw !== "object") return null;
	const r = raw as { listened_at?: unknown; track_metadata?: Record<string, unknown> };
	const m = r.track_metadata ?? {};
	const map = (m.mbid_mapping ?? {}) as {
		artists?: { artist_credit_name?: string; artist_mbid?: string }[];
		recording_mbid?: string;
		release_group_mbid?: string;
	};
	const first = map.artists?.[0];
	const artist = str(first?.artist_credit_name) || str(m.artist_name);
	const track = str(m.track_name);
	if (typeof r.listened_at !== "number" || !artist || !track) return null;
	const album = str(m.release_name);
	return {
		at: r.listened_at,
		artist,
		...(first?.artist_mbid ? { artistId: first.artist_mbid } : {}),
		track,
		...(map.recording_mbid ? { trackId: map.recording_mbid } : {}),
		...(album ? { album } : {}),
		...(album && map.release_group_mbid ? { albumId: map.release_group_mbid } : {}),
	};
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function client(user: string, token = "", fetchImpl: typeof fetch = fetch): Client {
	const get = async (path: string) => {
		for (let attempt = 0; ; attempt++) {
			const res = await fetchImpl(`${API}/user/${encodeURIComponent(user)}${path}`, {
				headers: { "user-agent": "tristantimblin.dev data worker", ...(token ? { authorization: `Token ${token}` } : {}) },
			});
			if (res.status === 429 && attempt < 3) {
				// The limit resets in a few seconds; wait it out.
				const wait = Number(res.headers.get("x-ratelimit-reset-in")) || 5;
				await new Promise((r) => setTimeout(r, Math.min(wait, 30) * 1000));
				continue;
			}
			if (!res.ok) throw new Error(`ListenBrainz ${path}: ${res.status}`);
			const remaining = Number(res.headers.get("x-ratelimit-remaining"));
			if (remaining === 0) {
				const wait = Number(res.headers.get("x-ratelimit-reset-in")) || 5;
				await new Promise((r) => setTimeout(r, Math.min(wait, 30) * 1000));
			}
			return (await res.json()) as { payload: Record<string, unknown> };
		}
	};
	return {
		async count() {
			const { payload } = await get("/listen-count");
			if (typeof payload.count !== "number") throw new Error("ListenBrainz listen-count: no count");
			return payload.count;
		},
		async after(minTs) {
			const { payload } = await get(`/listens?min_ts=${minTs}&count=${PAGE}`);
			const raw: unknown[] = Array.isArray(payload.listens) ? payload.listens : [];
			const listens = raw
				.map(toListen)
				.filter((l): l is Listen => l !== null)
				.sort((a, b) => a.at - b.at);
			const times = raw.map((l) => (l as { listened_at?: unknown })?.listened_at).filter((t): t is number => typeof t === "number");
			return { listens, newest: times.length ? Math.max(...times) : null, seen: raw.length, full: raw.length >= PAGE };
		},
	};
}
