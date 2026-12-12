// Hevy's public API (https://api.hevyapp.com, docs at developers.hevy.com):
// a personal key, which needs Hevy Pro, in an `api-key` header. THE KEY CAN
// WRITE: it creates and edits workouts as the account. This client only
// makes GET requests.

export const BASE = "https://api.hevyapp.com/v1";
/** The API's maximum page size for /workouts. */
export const PAGE_SIZE = 10;

export interface HevySet {
	index?: number;
	type?: string | null;
	weight_kg?: number | null;
	reps?: number | null;
	distance_meters?: number | null;
	duration_seconds?: number | null;
	rpe?: number | null;
}

export interface HevyExercise {
	index?: number;
	title?: string | null;
	exercise_template_id: string;
	superset_id?: number | null;
	sets?: HevySet[];
}

export interface HevyWorkout {
	id: string;
	title?: string | null;
	start_time: string;
	end_time?: string | null;
	updated_at?: string | null;
	exercises?: HevyExercise[];
}

export interface HevyTemplate {
	id: string;
	title?: string;
	type?: string;
	primary_muscle_group?: string;
	secondary_muscle_groups?: string[];
	equipment?: string;
	is_custom?: boolean;
}

export interface Client {
	/** GET a path's JSON. With `missing`, a 404 returns it instead of failing. */
	get<T>(path: string, missing?: T): Promise<T>;
	/** Requests made so far, retries included. */
	requests: number;
}

// A rate limit (429) or a server error is retried a few times, backing off
// (or waiting as long as Retry-After asks); anything else fails at once.
const RETRIES = 3;
const BACKOFF_MS = 1_000;
const retryable = (status: number) => status === 429 || status >= 500;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function client(key: string, f: typeof fetch = fetch, sleep = wait): Client {
	const c: Client = {
		requests: 0,
		async get<T>(path: string, missing?: T): Promise<T> {
			for (let attempt = 0; ; attempt++) {
				c.requests++;
				const res = await f(`${BASE}${path}`, {
					method: "GET",
					headers: { "api-key": key, accept: "application/json" },
					signal: AbortSignal.timeout(30_000),
				});
				if (res.ok) return (await res.json()) as T;
				if (res.status === 404 && missing !== undefined) return missing;
				if (retryable(res.status) && attempt < RETRIES) {
					const after = Number(res.headers.get("retry-after"));
					await sleep(after > 0 ? after * 1_000 : BACKOFF_MS * 2 ** attempt);
					continue;
				}
				throw new Error(
					`${res.status} ${res.statusText} from Hevy ${path.split("?")[0]}` + (res.status === 401 ? " (bad or revoked API key, or Pro lapsed)" : ""),
				);
			}
		},
	};
	return c;
}

/** `fn` over `items`, BATCH at a time: Hevy rate-limits a burst. */
const BATCH = 4;
export async function inBatches<T, R>(items: T[], fn: (x: T) => Promise<R>): Promise<R[]> {
	const out: R[] = [];
	for (let i = 0; i < items.length; i += BATCH) out.push(...(await Promise.all(items.slice(i, i + BATCH).map(fn))));
	return out;
}
