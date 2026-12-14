/**
 * /chat-data/<name>.json — the chat's JSON datasets, as
 * src/pages/chat-data/[name].csv.ts publishes the CSV ones (read that for
 * why the extension is in the file name): the file of that name in
 * src/data, parsed first so a malformed one fails the build.
 *
 * posts.json (src/lib/chat-posts.ts) is also checked against the site's own
 * collections: every published post and demo, and nothing else, with the
 * title, date, number and url the site gives it. So a card in the chat
 * never links to a page the build doesn't make, and a stale index fails
 * the build instead of answering with last week's posts.
 */
import type { APIRoute, GetStaticPaths } from "astro";
import { getCollection } from "astro:content";
import { bundled } from "../../lib/chat-data";
import { byDateDesc, demoHref, isoDate, padNo, postHref, postPlaces } from "../../lib/blog";
import { REGISTRY } from "../../../worker/src/capabilities";
import { contentType } from "../../../worker/src/core/source";
import type { PostEntry } from "../../../worker/src/sources/posts";

const EXT = ".json";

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
				const text = await bundled(d.name);
				const data = d.parse(text);
				if (d.name === "posts.json") checkPosts(data as PostEntry[], await published());
				return { params: { name: d.name.slice(0, -EXT.length) }, props: { text } };
			}),
	)) satisfies GetStaticPaths;

export const GET: APIRoute = ({ params, props }) =>
	new Response(props.text as string, { headers: { "content-type": contentType(`${params.name}${EXT}`) } });
