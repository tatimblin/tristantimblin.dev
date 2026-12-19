/**
 * /chat-data/posts.json — the dataset the /ask Worker reads from the site
 * (worker/src/load.ts; every other one comes from the Data Worker): the
 * posts index, src/data/posts.json, as is, parsed first so a malformed one
 * fails the build. Published on every build, the nightly's included, so the
 * Worker is as fresh as the site without its own deploy. Not a page: no
 * sitemap entry, and public/_headers marks the path noindex.
 *
 * The extension is in the file name, so Astro treats the route as a file:
 * `trailingSlash: 'always'` would otherwise make the dev server answer only
 * /chat-data/posts.json/ and 404 the real URL.
 *
 * The index (src/lib/chat-posts.ts) is also checked against the site's own
 * collections: every published post and demo, and nothing else, with the
 * title, date, number and url the site gives it (an unlisted post has no
 * number). So a card in the chat never links to a page the build doesn't
 * make, and a stale index fails the build instead of answering with last
 * week's posts.
 */
import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { PostsIndex, type PostEntry, type PostKind } from "@whois/domain/posts";
import text from "../../data/posts.json?raw";
import { byDateDesc, isoDate, postHref } from "../../lib/blog";
import { sitePlaces } from "../../lib/chat-posts";

/** What the site says of each published post and demo, as the index has it. */
async function published() {
	const txt = byDateDesc(await getCollection("txt", (e) => !e.data.draft));
	const demos = byDateDesc(await getCollection("demos", (e) => !e.data.draft));
	const site = (kind: PostKind, newestFirst: typeof txt | typeof demos) => {
		const places = sitePlaces(kind, newestFirst);
		return newestFirst.map((e, i) => ({ kind, slug: e.id, title: e.data.title, date: isoDate(e.data.date), ...places[i]! }));
	};
	const unlisted = txt.filter((e) => e.data.unlisted).map((e) => ({ kind: "txt", slug: e.id, title: e.data.title, date: isoDate(e.data.date), url: postHref(e.id) }));
	return [...site("txt", txt.filter((e) => !e.data.unlisted)), ...site("demo", demos), ...unlisted];
}

function checkPosts(index: PostEntry[], site: Awaited<ReturnType<typeof published>>) {
	const key = (e: { kind: string; slug: string; title: string; date: string; url: string; number?: string }) =>
		JSON.stringify([e.kind, e.slug, e.title, e.date, e.url, e.number]);
	const want = site.map(key).sort();
	const have = index.map(key).sort();
	if (JSON.stringify(want) !== JSON.stringify(have))
		throw new Error(`src/data/posts.json disagrees with src/content: run \`bun run chat:posts\`.\n  site:  ${want.join("\n         ")}\n  index: ${have.join("\n         ")}`);
}

export const GET: APIRoute = async () => {
	checkPosts(PostsIndex.parse(JSON.parse(text)), await published());
	return new Response(text, { headers: { "content-type": "application/json; charset=utf-8" } });
};
