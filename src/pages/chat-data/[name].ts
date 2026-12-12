/**
 * /chat-data/<name> — the datasets the /ask Worker reads (worker/src/load.ts),
 * one per dataset a chat capability lists (worker/src/core/source.ts): the
 * file of that name in src/data, as is. Published on every build, the
 * nightly's included, so the Worker is as fresh as the site without its own
 * deploy. Each is parsed here first, so a malformed file fails the build
 * rather than reaching the Worker. Not a page: no sitemap entry, and
 * public/_headers marks the path noindex.
 */
import type { APIRoute, GetStaticPaths } from "astro";
import { bundled } from "../../lib/chat-data";
import { REGISTRY } from "../../../worker/src/capabilities";
import { contentType } from "../../../worker/src/core/source";

export const getStaticPaths = (async () =>
	Promise.all(
		REGISTRY.datasets.map(async (d) => {
			const text = await bundled(d.name);
			d.parse(text);
			return { params: { name: d.name }, props: { text } };
		}),
	)) satisfies GetStaticPaths;

export const GET: APIRoute = ({ params, props }) =>
	new Response(props.text as string, { headers: { "content-type": contentType(params.name!) } });
