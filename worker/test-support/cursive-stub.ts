// A stand-in for Tristan's Cursive records (sources/cursive.ts), for tests
// and the evals' stub: one JSON-LD graph shaped like the appview's search
// answer, read through the real parser. Never the network.
//
// Three places in Madrid (the names and scores of his real reviews there),
// two made-up ones in San Francisco (one with no score, one with its address
// flattened onto the place, as older records have it), and one comment on a
// made-up page, with the page inline.

import { recordsOf, TRISTAN_DID, type CursiveRecord } from "../src/sources/cursive";

const me = (rkey: string, kind = "review") => `at://${TRISTAN_DID}/info.cursive.creativeWork.${kind}/${rkey}`;
const place = (rkey: string) => `at://${TRISTAN_DID}/info.cursive.organization.restaurant/${rkey}`;

const review = (rkey: string, about: string, date: string, body: string, rating?: number) => ({
	"@id": me(rkey),
	"@type": "Review",
	dateCreated: `${date}T19:30:00.000Z`,
	reviewBody: body,
	itemReviewed: { "@id": place(about) },
	...(rating !== undefined ? { reviewRating: { "@type": "Rating", ratingValue: rating, bestRating: 5 } } : {}),
});

/** The reviews' graph: each review and the place it's about. */
export const CURSIVE_REVIEWS_GRAPH = {
	"@context": "https://schema.org",
	"@graph": [
		review("r1", "quispe", "2026-11-02", "Really impressive menu and good cocktails. We got a wide range of small dishes, all very good and interesting.", 5),
		review("r2", "makaa", "2026-11-03", "Lovely tasting menu in a tiny room. The bread course was the best thing I ate all week.", 4.5),
		review("r3", "her", "2026-11-04", "The pizza was soggy and the service slow. Fine for a quick bite near the station.", 2),
		review("r4", "hilltop", "2026-12-01", "Rich tonkotsu and springy noodles. Worth the line on a cold night.", 4),
		review("r5", "corner", "2026-12-10", "Good morning buns, a little sweet. I'd come back for coffee."),
		{ "@id": place("quispe"), "@type": "Restaurant", name: "Quispe", url: "https://resy.com/cities/madrid/quispe", address: { "@type": "PostalAddress", addressLocality: "Madrid", addressCountry: "ES" }, servesCuisine: ["Peruvian"] },
		{ "@id": place("makaa"), "@type": "Restaurant", name: "Makáá", sameAs: ["https://maps.google.com/?cid=1"], address: { addressLocality: "Madrid" } },
		{ "@id": place("her"), "@type": "Restaurant", name: "Restaurante Her", address: { addressLocality: "Madrid" }, servesCuisine: ["Mediterranean", "Pizza"] },
		{ "@id": place("hilltop"), "@type": "Restaurant", name: "Hilltop Noodle Bar", addressLocality: "San Francisco", addressRegion: "CA", servesCuisine: "Japanese, Ramen" },
		{ "@id": place("corner"), "@type": "Bakery", name: "Corner Bakery Co", address: { addressLocality: "San Francisco" } },
	],
};

/** The comments' graph: one comment, its page inline. */
export const CURSIVE_COMMENTS_GRAPH = {
	"@graph": [
		{
			"@id": me("c1", "comment"),
			"@type": "Comment",
			dateCreated: "2026-12-05T08:00:00.000Z",
			text: "Clear explanation of write-ahead logs. The diagrams carry it.",
			parentItem: { "@id": "https://example.com/wal", "@type": "WebPage", name: "How write-ahead logs work", url: "https://example.com/wal" },
		},
	],
};

/** His records, as the live source returns them. */
export const CURSIVE: CursiveRecord[] = [...recordsOf(CURSIVE_REVIEWS_GRAPH, "review"), ...recordsOf(CURSIVE_COMMENTS_GRAPH, "comment")];

/** The live source stand-in, for memoryLoader's `live`. */
export const cursiveStub = async (): Promise<CursiveRecord[]> => CURSIVE;
