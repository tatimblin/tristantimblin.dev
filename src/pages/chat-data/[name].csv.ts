/**
 * /chat-data/<name>.csv — the datasets the /ask Worker reads
 * (worker/src/load.ts), one per CSV dataset a chat capability lists
 * (worker/src/core/source.ts): the file of that name in src/data, as is.
 * Published on every build, the nightly's included, so the Worker is as
 * fresh as the site without its own deploy. Each is parsed here first, so a
 * malformed file fails the build rather than reaching the Worker. Not a
 * page: no sitemap entry, and public/_headers marks the path noindex.
 *
 * The extension is in the file name, not the param, so Astro treats the
 * route as a file: `trailingSlash: 'always'` would otherwise make the dev
 * server answer only /chat-data/bike-stats.csv/ and 404 the real URL (a
 * build writes the file either way). A dataset of another kind gets its own
 * [name].<ext>.ts beside this one; chat-data.test.ts checks every dataset has
 * one.
 */
import type { APIRoute, GetStaticPaths } from "astro";
import { bundled } from "../../lib/chat-data";
import { REGISTRY } from "../../../worker/src/capabilities";
import { contentType } from "../../../worker/src/core/source";

const EXT = ".csv";

export const getStaticPaths = (async () =>
	Promise.all(
		REGISTRY.datasets
			.filter((d) => d.name.endsWith(EXT))
			.map(async (d) => {
				const text = await bundled(d.name);
				d.parse(text);
				return { params: { name: d.name.slice(0, -EXT.length) }, props: { text } };
			}),
	)) satisfies GetStaticPaths;

export const GET: APIRoute = ({ params, props }) =>
	new Response(props.text as string, { headers: { "content-type": contentType(`${params.name}${EXT}`) } });
