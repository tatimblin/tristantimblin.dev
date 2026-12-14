/**
 * /chat-data/<name>.json — the datasets the /ask Worker reads from the site
 * (worker/src/load.ts; the ride log comes from the Data Worker instead): the
 * file of that name in src/data, as is, parsed first so a malformed one
 * fails the build. Published on every build, the nightly's included, so the
 * Worker is as fresh as the site without its own deploy. Not a page: no
 * sitemap entry, and public/_headers marks the path noindex.
 *
 * The extension is in the file name, not the param, so Astro treats the
 * route as a file: `trailingSlash: 'always'` would otherwise make the dev
 * server answer only /chat-data/posts.json/ and 404 the real URL.
 *
 * posts.json (src/lib/chat-posts.ts) is also checked against the site's own
 * collections: every published post and demo, and nothing else, with the
 * title, date, number and url the site gives it. So a card in the chat
 * never links to a page the build doesn't make, and a stale index fails
 * the build instead of answering with last week's posts.
 */
import type { APIRoute, GetStaticPaths } from "astro";
import { getCollection } from "astro:content";
import { byDateDesc, demoHref, isoDate, padNo, postHref, postPlaces } from "../../lib/blog";
import { REGISTRY } from "../../../worker/src/capabilities";
import { contentType } from "../../../worker/src/core/source";
import type { PostEntry } from "../../../worker/src/sources/posts";

const EXT = ".json";
// Read at build only: an endpoint's imports never reach a page's bundle.
const DATA = import.meta.glob<string>("../../data/*.json", { query: "?raw", import: "default" });

/** What the site says of each published post and demo, as the index has it. */
async function published() {
	const txt = byDateDesc(await getCollection("txt", (e) => !e.data.draft));
	const demos = byDateDesc(await getCollection("demos", (e) => !e.data.draft));
	const tp = postPlaces(txt);
	const dp = postPlaces(demos);
	return [
		...txt.map((e) => ({ kind: "txt", slug: e.id, title: e.data.title, date: isoDate(e.data.date), url: postHref(e.id), number: `txt / ${padNo(tp.get(e.id)!.no)}` })),
		...demos.map((e) => ({ kind: "demo", slug: e.id, title: e.data.title, date: isoDate(e.data.date), url: demoHref(e.id), number: `demo / ${padNo(dp.get(e.id)!.no)}` })),
	];
}

function checkPosts(index: PostEntry[], site: Awaited<ReturnType<typeof published>>) {
	const key = (e: { kind: string; slug: string; title: string; date: string; url: string; number: string }) =>
		JSON.stringify([e.kind, e.slug, e.title, e.date, e.url, e.number]);
	const want = site.map(key).sort();
	const have = index.map(key).sort();
	if (JSON.stringify(want) !== JSON.stringify(have))
		throw new Error(`src/data/posts.json disagrees with src/content: run \`bun run chat:posts\`.\n  site:  ${want.join("\n         ")}\n  index: ${have.join("\n         ")}`);
}

export const getStaticPaths = (async () =>
	Promise.all(
		REGISTRY.datasets
			.filter((d) => d.name.endsWith(EXT))
			.map(async (d) => {
				const text = await DATA[`../../data/${d.name}`]!();
				const data = d.parse(text);
				if (d.name === "posts.json") checkPosts(data as PostEntry[], await published());
				return { params: { name: d.name.slice(0, -EXT.length) }, props: { text } };
			}),
	)) satisfies GetStaticPaths;

export const GET: APIRoute = ({ params, props }) =>
	new Response(props.text as string, { headers: { "content-type": contentType(`${params.name}${EXT}`) } });
