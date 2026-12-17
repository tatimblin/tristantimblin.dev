// What the cursive tool knows how to show, one entry per kind of thing
// Tristan writes about on Cursive. Each says which of his records it covers
// (a collection, and the schema.org types of what they're about), what the
// card's header calls them, and how a row reads: its dim line under the
// name, and its link. Everything else (the score or month on the left, his
// words under it) is the same for every kind, in cursive.ts.
//
// ADDING A KIND (Cursive starts carrying hotels, say): an entry here,
//   hotels: { collection: "review", types: ["Hotel", "LodgingBusiness"],
//             label: "staying", noun: ["hotel", "hotels"],
//             means: "hotels he's stayed at and reviewed",
//             meta: (s) => join([s.city]), link: placeLink },
// The tool's `about` input and how the model reads it come from this
// table. worker/README.md "Adding a Cursive kind" has the rest: a test,
// an eval, and when the card or the topic needs more.

import type { CursiveCollection, CursiveSubject } from "../sources/cursive";

export interface CursiveKind {
	/** The collection its records are in. */
	collection: CursiveCollection;
	/** The schema.org types of what they're about; empty for any. */
	types: string[];
	/** The card's header: "eating · madrid". */
	label: string;
	/** What one is called in a sentence, and more than one. */
	noun: readonly [string, string];
	/** What the kind covers, for the model: "web pages he's commented on". */
	means: string;
	/** The dim line under a row's name: "Peruvian · Madrid". */
	meta(s: CursiveSubject): string | undefined;
	/** The row's link: its own site, or the best of its other pages. */
	link(s: CursiveSubject): string | undefined;
}

/** Parts that are there, joined with " · ". */
export const join = (parts: (string | undefined)[]) => parts.filter((p): p is string => !!p && !!p.trim()).join(" · ") || undefined;

/** A place's link: its own site, else its map, a booking page, any page. */
const PLACE_HOSTS = [/(^|\.)google\.[a-z.]+$/, /(^|\.)resy\.com$/, /(^|\.)opentable\.com$/, /(^|\.)yelp\.com$/];
export function placeLink(s: CursiveSubject): string | undefined {
	if (s.url) return s.url;
	const host = (u: string) => {
		try {
			return new URL(u).hostname;
		} catch {
			return "";
		}
	};
	for (const re of PLACE_HOSTS) {
		const hit = s.sameAs.find((u) => re.test(host(u)));
		if (hit) return hit;
	}
	return s.sameAs[0];
}

/** A page's site, as its link shows it: "nytimes.com". */
export const siteOf = (u?: string) => {
	try {
		return u ? new URL(u).hostname.replace(/^www\./, "") : undefined;
	} catch {
		return undefined;
	}
};

export const CURSIVE_KINDS = {
	places: {
		collection: "review",
		types: ["Restaurant", "FoodEstablishment", "CafeOrCoffeeShop", "BarOrPub", "Bakery"],
		label: "eating",
		noun: ["place", "places"],
		means: "restaurants, cafés, bars and bakeries he's reviewed",
		meta: (s) => join([s.cuisine.slice(0, 2).join(", "), s.city]),
		link: placeLink,
	},
	pages: {
		collection: "comment",
		types: [],
		label: "comments",
		noun: ["page", "pages"],
		means: "web pages he's commented on",
		meta: (s) => siteOf(s.url ?? s.sameAs[0]),
		link: (s) => s.url ?? s.sameAs[0],
	},
} as const satisfies Record<string, CursiveKind>;

export type CursiveKindKey = keyof typeof CURSIVE_KINDS;
export const KIND_KEYS = Object.keys(CURSIVE_KINDS) as [CursiveKindKey, ...CursiveKindKey[]];

/** Whether a record of `collection` about `s` is one of `kind`'s. */
export const isKind = (kind: CursiveKind, collection: CursiveCollection, s: CursiveSubject | null) =>
	collection === kind.collection && !!s && (!kind.types.length || kind.types.includes(s.type));
