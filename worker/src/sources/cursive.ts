// Tristan's records on Cursive (cursive.info), for the cursive capability:
// his reviews (the places he's eaten, and later whatever else he reviews)
// and his comments on web pages, each with the thing it's about. Read from
// the Cursive appview's public search, the same one the cursive.info
// homepage demo reads, scoped to his account: no sign-in and no secret, so
// nothing here is private. A sign-in could replace this one file later.
//
// One read takes all of his records at once (he has tens, not thousands),
// kept for ten minutes; the capability filters and sorts them itself, so a
// question costs no request of its own.
//
// What the appview answers is a JSON-LD graph: each review with its
// `itemReviewed` as a reference, and the item itself as another node of
// the graph (a comment's `parentItem` the same way, or inline). A node it
// can't read is skipped, never a failed read.

import { z } from "zod";
import { defineLive } from "../core/source";

/** The appview's public search. */
export const CURSIVE_SEARCH_URL = "https://api.cursive.info/api/search";
/** Tristan's account (the homepage demo's `tristan` profile pins the same). */
export const TRISTAN_DID = "did:plc:xius3nfxhfc3qqb65lj5sibu";

/** The collections read: his reviews, and his comments on pages. */
export const COLLECTIONS = {
	review: "info.cursive.creativeWork.review",
	comment: "info.cursive.creativeWork.comment",
} as const;
export type CursiveCollection = keyof typeof COLLECTIONS;

/** The most of his records read (pages of 50 per collection). */
const PAGE = 50;
const MAX_PAGES = 4;
/** How long one page may take before the read gives up. */
const TIMEOUT_MS = 5000;

/** What a record is about: a place, a page, later a hotel or a book. */
export interface CursiveSubject {
	/** Its schema.org type, as the record says it: "Restaurant", "WebPage". */
	type: string;
	name: string;
	/** Its own site, and its other pages (a map, a booking page). */
	url?: string;
	sameAs: string[];
	city?: string;
	region?: string;
	country?: string;
	/** For a place: what it serves ("Peruvian"). */
	cuisine: string[];
	keywords: string[];
}

/** One of Tristan's records. */
export interface CursiveRecord {
	uri: string;
	collection: CursiveCollection;
	/** The day he wrote it, "2026-09-24". */
	written: string;
	/** His words, whole. */
	body: string;
	/** His rating, out of 10 (a 4.5 of 5 is a 9), when he gave one. */
	score?: number;
	subject: CursiveSubject | null;
}

const Str = z.string().min(1);
const Strings = z.union([z.array(z.string()), z.string()]).transform((v) => (Array.isArray(v) ? v : v.split(/\s*,\s*/)).map((s) => s.trim()).filter(Boolean));
const Address = z.object({ addressLocality: Str.optional(), addressRegion: Str.optional(), addressCountry: Str.optional() }).passthrough();

const Subject = z
	.object({
		"@type": z.union([Str, z.array(Str)]).optional(),
		name: Str.optional(),
		headline: Str.optional(),
		url: Str.optional(),
		sameAs: Strings.optional(),
		address: z.union([Address, z.string()]).optional(),
		// Some older records carry the address's parts on the place itself.
		addressLocality: Str.optional(),
		addressRegion: Str.optional(),
		addressCountry: Str.optional(),
		servesCuisine: Strings.optional(),
		keywords: Strings.optional(),
	})
	.passthrough();

// A reference to another node of the graph, the node inline (maybe with
// no id of its own), or a bare id.
const Ref = z.union([Str, z.object({ "@id": Str.optional() }).passthrough()]);

const Record = z
	.object({
		"@id": Str,
		dateCreated: Str.optional(),
		reviewBody: z.string().optional(),
		text: z.string().optional(),
		reviewRating: z.object({ ratingValue: z.coerce.number(), bestRating: z.coerce.number().optional() }).passthrough().optional(),
		itemReviewed: Ref.optional(),
		parentItem: Ref.optional(),
	})
	.passthrough();

const Graph = z.object({ "@graph": z.array(z.unknown()).default([]), "aw:cursor": z.string().optional() }).passthrough();

const https = (u?: string) => (u && /^https:\/\/[^\s]+$/.test(u) ? u : undefined);

/** A node as a subject, or null when it has no name. */
export function subjectOf(node: unknown): CursiveSubject | null {
	const s = Subject.safeParse(node);
	if (!s.success) return null;
	const d = s.data;
	const name = d.name ?? d.headline;
	if (!name) return null;
	const a = typeof d.address === "object" ? d.address : {};
	const type = Array.isArray(d["@type"]) ? d["@type"][0]! : (d["@type"] ?? "Thing");
	return {
		type,
		name,
		url: https(d.url),
		sameAs: (d.sameAs ?? []).map(https).filter((u): u is string => !!u),
		city: a.addressLocality ?? d.addressLocality,
		region: a.addressRegion ?? d.addressRegion,
		country: a.addressCountry ?? d.addressCountry,
		cuisine: d.servesCuisine ?? [],
		keywords: d.keywords ?? [],
	};
}

/** A rating as out of 10, whole: 4.5 of 5 is 9. */
export const outOfTen = (value: number, best = 5) => (best > 0 && Number.isFinite(value) ? Math.max(0, Math.min(10, Math.round((value / best) * 10))) : undefined);

/** A graph's records of a collection, by Tristan, each with its subject:
 *  the node its reference names, or the inline one. */
export function recordsOf(graph: unknown, collection: CursiveCollection): CursiveRecord[] {
	const g = Graph.safeParse(graph);
	if (!g.success) return [];
	const nodes = g.data["@graph"];
	const byId = new Map<string, unknown>();
	for (const n of nodes) if (n && typeof n === "object" && typeof (n as { "@id"?: unknown })["@id"] === "string") byId.set((n as { "@id": string })["@id"], n);
	// His own records only (an older one may sit under the pub.structured
	// names Cursive had before, so by account, not by collection).
	const prefix = `at://${TRISTAN_DID}/`;
	const out: CursiveRecord[] = [];
	for (const n of nodes) {
		const r = Record.safeParse(n);
		if (!r.success || !r.data["@id"].startsWith(prefix)) continue;
		const d = r.data;
		const body = (d.reviewBody ?? d.text ?? "").trim();
		// A review or a comment is about something; a node about nothing is
		// the thing itself (a place he published), not one of his records.
		const ref = d.itemReviewed ?? d.parentItem;
		if (!ref) continue;
		const node = typeof ref === "string" ? byId.get(ref) : ((ref["@id"] ? byId.get(ref["@id"]) : undefined) ?? ref);
		const score = d.reviewRating ? outOfTen(d.reviewRating.ratingValue, d.reviewRating.bestRating) : undefined;
		out.push({
			uri: d["@id"],
			collection,
			written: /^\d{4}-\d{2}-\d{2}/.test(d.dateCreated ?? "") ? d.dateCreated!.slice(0, 10) : "",
			body,
			...(score !== undefined ? { score } : {}),
			subject: subjectOf(node),
		});
	}
	return out;
}

/** One collection, every page (up to MAX_PAGES), newest first. */
async function readCollection(fetchImpl: typeof fetch, collection: CursiveCollection, url: string): Promise<CursiveRecord[]> {
	const out: CursiveRecord[] = [];
	let cursor: string | undefined;
	for (let page = 0; page < MAX_PAGES; page++) {
		const res = await fetchImpl(url, {
			method: "POST",
			headers: { "content-type": "application/json", accept: "application/ld+json, application/json" },
			signal: AbortSignal.timeout(TIMEOUT_MS),
			body: JSON.stringify({
				collection: COLLECTIONS[collection],
				authors: [TRISTAN_DID],
				viewer: TRISTAN_DID,
				order: "recency",
				limit: PAGE,
				full_text: true,
				...(cursor ? { cursor } : {}),
			}),
		});
		if (!res.ok) throw new Error(`cursive search HTTP ${res.status}`);
		const graph = (await res.json()) as unknown;
		out.push(...recordsOf(graph, collection));
		const next = Graph.safeParse(graph);
		cursor = next.success ? next.data["aw:cursor"] : undefined;
		if (!cursor) break;
	}
	return out;
}

/** Every review and comment of his, each once. Throws when the appview
 *  doesn't answer, so the capability can say it can't reach it. */
export async function readCursive(fetchImpl: typeof fetch = fetch, url = CURSIVE_SEARCH_URL): Promise<CursiveRecord[]> {
	// The comments are a bonus: a read of them that fails leaves the reviews.
	const [reviews, comments] = await Promise.all([readCollection(fetchImpl, "review", url), readCollection(fetchImpl, "comment", url).catch(() => [])]);
	const seen = new Set<string>();
	return [...reviews, ...comments].filter((r) => !seen.has(r.uri) && seen.add(r.uri));
}

/** His records as a source: read live, kept for ten minutes. */
export const cursive = defineLive<CursiveRecord[]>({
	name: "cursive",
	ttlSeconds: 600,
	read: ({ fetch }) => readCursive(fetch),
});
