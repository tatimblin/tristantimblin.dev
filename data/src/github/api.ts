// GitHub's GraphQL API: the viewer's two years of calendar and commit days,
// the past year's pull requests and their own public repositories' stars
// and newest releases. Returns the pieces
// summarise() takes, every page gathered; deciding what is published is
// summarise.ts's job, and storing it index.ts's.

const API = "https://api.github.com/graphql";
const YEAR_MS = 365 * 864e5;
// Contributions per repository per request: the API's maximum.
const PAGE = 100;

/* The payload's shapes, as far as this Worker reads them. */
export interface Repository {
	id: string;
	nameWithOwner?: string | null;
	isPrivate?: boolean | null;
	url?: string | null;
	primaryLanguage?: { name: string; color?: string | null } | null;
	owner?: { login: string } | null;
}
export interface CommitNode {
	occurredAt: string;
	commitCount: number;
}
export interface PRNode {
	occurredAt: string;
	pullRequest: { number: number; url: string };
}
export interface Entry<N> {
	repository: Repository;
	nodes: N[];
}
export interface Week {
	contributionDays: { date: string; contributionCount: number }[];
}
export interface StarRepo {
	nameWithOwner?: string;
	url?: string;
	isPrivate?: boolean | null;
	primaryLanguage?: { name: string } | null;
	stargazerCount: number;
	/** Its newest releases (releases.ts keeps the published ones). */
	releases?: { nodes: (ReleaseNode | null)[] } | null;
}
export interface ReleaseNode {
	tagName: string;
	name?: string | null;
	url: string;
	publishedAt?: string | null;
	isDraft?: boolean | null;
}
export interface Viewer {
	login: string;
	contributionsCollection: {
		startedAt: string;
		contributionCalendar: { weeks: Week[] };
		commitContributionsByRepository: (Entry<CommitNode> & { contributions: Connection<CommitNode> })[];
		pullRequestContributionsByRepository: (Entry<PRNode> & { contributions: Connection<PRNode> })[];
	};
}
interface Connection<N> {
	pageInfo: { hasNextPage: boolean; endCursor: string | null };
	nodes: N[];
}

/** What summarise() takes, minus the stamp and day count. */
export interface Gathered {
	viewer: Viewer;
	earlierWeeks: Week[];
	commitRepos: Entry<CommitNode>[];
	prRepos: Entry<PRNode>[];
	starRepos: StarRepo[];
	/** The earlier window's start, ISO: commits from here on are this run's. */
	from: string;
	requests: number;
}

// The calendar query. `$after` pages every repository's contributions at
// once (the cursors are offsets); `window` is none for the past year or a
// from/to pair for the one before.
const QUERY = (window: string) => `
query ($after: String) {
  viewer {
    login
    contributionsCollection${window} {
      startedAt
      contributionCalendar {
        weeks { contributionDays { date contributionCount } }
      }
      commitContributionsByRepository(maxRepositories: 100) {
        repository { id nameWithOwner isPrivate url primaryLanguage { name color } }
        contributions(first: ${PAGE}, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { occurredAt commitCount }
        }
      }
      pullRequestContributionsByRepository(maxRepositories: 100) {
        repository { id nameWithOwner isPrivate owner { login } }
        contributions(first: ${PAGE}, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { occurredAt pullRequest { number url } }
        }
      }
    }
  }
}`;

// The viewer's own public, non-fork repositories. The card reads only the
// counts; the names are public too, and the stars tool lists them. Each
// one's newest `$releases` releases come in the same request (releases.ts),
// so the releases cost no request of their own.
const STARS = `
query ($after: String, $releases: Int!) {
  viewer {
    repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      pageInfo { hasNextPage endCursor }
      nodes {
        nameWithOwner url isPrivate primaryLanguage { name } stargazerCount
        releases(first: $releases, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { tagName name url publishedAt isDraft } }
      }
    }
  }
}`;

/** Releases a repository the run reads: the newest few, or more when D1
 *  has none yet (the first run's backfill). */
export const RELEASES = { recent: 10, backfill: 50 };

export function client(token: string, fetcher: typeof fetch = fetch, opts: { releases?: number } = {}) {
	let requests = 0;
	async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
		requests++;
		const res = await fetcher(API, {
			method: "POST",
			headers: {
				authorization: `bearer ${token}`,
				"content-type": "application/json",
				// GitHub requires a User-Agent on API requests.
				"user-agent": "tristantimblin-data",
			},
			body: JSON.stringify({ query, variables }),
			signal: AbortSignal.timeout(30_000),
		});
		if (!res.ok) throw new Error(`GitHub API HTTP ${res.status} ${res.statusText}`);
		const payload = (await res.json()) as { data?: { viewer?: T }; errors?: unknown[] };
		if (payload.errors?.length) throw new Error(`GraphQL errors: ${JSON.stringify(payload.errors).slice(0, 300)}`);
		return payload.data?.viewer as T;
	}
	const query = (after: string | null, window = "") => graphql<Viewer>(QUERY(window), { after });

	/** Every page of one ...ByRepository list, gathered per repository. */
	async function gather<N>(first: Viewer, pick: (v: Viewer) => (Entry<N> & { contributions: Connection<N> })[] | undefined, window = "") {
		const repos = new Map<string, Entry<N>>();
		const add = (list: (Entry<N> & { contributions: Connection<N> })[], only?: Set<string>) => {
			for (const e of list) {
				const id = e?.repository?.id;
				if (!id || (only && !only.has(id))) continue;
				const entry = repos.get(id) ?? { repository: e.repository, nodes: [] };
				entry.nodes.push(...(e.contributions?.nodes ?? []));
				repos.set(id, entry);
			}
		};
		let list = pick(first) ?? [];
		add(list);
		for (let round = 0; round < 20; round++) {
			const more = list.filter((e) => e.contributions?.pageInfo?.hasNextPage);
			if (!more.length) break;
			const after = more[0]!.contributions.pageInfo.endCursor;
			const ids = new Set(more.filter((e) => e.contributions.pageInfo.endCursor === after).map((e) => e.repository.id));
			list = (pick(await query(after, window)) ?? []).filter((e) => ids.has(e?.repository?.id));
			add(list, ids);
		}
		return [...repos.values()];
	}

	async function starRepos() {
		const nodes: StarRepo[] = [];
		let after: string | null = null;
		for (let page = 0; page < 50; page++) {
			const repos: { pageInfo: Connection<StarRepo>["pageInfo"]; nodes: StarRepo[] } | undefined = (
				await graphql<{ repositories?: { pageInfo: Connection<StarRepo>["pageInfo"]; nodes: StarRepo[] } }>(STARS, { after, releases: opts.releases ?? RELEASES.recent })
			)?.repositories;
			nodes.push(...(repos?.nodes ?? []));
			if (!repos?.pageInfo?.hasNextPage) break;
			after = repos.pageInfo.endCursor;
		}
		return nodes;
	}

	return {
		async gather(): Promise<Gathered> {
			const viewer = await query(null);
			// Stale-auth guard: a broken token reads as an empty
			// calendar, which would wipe the card.
			const weeks = viewer?.contributionsCollection?.contributionCalendar?.weeks ?? [];
			if (!weeks.some((w) => w.contributionDays?.some((d) => d.contributionCount > 0)))
				throw new Error("contribution calendar is empty: auth likely broken, nothing written");
			const started = Date.parse(viewer.contributionsCollection.startedAt);
			const from = new Date(started - YEAR_MS).toISOString();
			const earlier = `(from: "${from}", to: "${new Date(started - 1000).toISOString()}")`;
			const before = await query(null, earlier);
			const commits = (v: Viewer) => v?.contributionsCollection?.commitContributionsByRepository;
			const prs = (v: Viewer) => v?.contributionsCollection?.pullRequestContributionsByRepository;
			const out = {
				viewer,
				earlierWeeks: before?.contributionsCollection?.contributionCalendar?.weeks ?? [],
				commitRepos: [...(await gather(before, commits, earlier)), ...(await gather(viewer, commits))],
				prRepos: await gather(viewer, prs),
				starRepos: await starRepos(),
				from,
			};
			return { ...out, requests };
		},
	};
}
