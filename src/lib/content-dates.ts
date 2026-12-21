/**
 * The sitemap's lastmod for each post and demo, read straight off the
 * frontmatter (chat-posts.ts readContent, Astro's own parser): astro.config
 * runs before the content layer, so it cannot ask getCollection. A file's date
 * is `modified` when it has one, else `date`. Pages without a content date get
 * no lastmod.
 */
import { demoHref, postHref } from "./blog";
import { readContent } from "./chat-posts";

/** Pathname (`/txt/<id>/`, `/demo/<id>/`) → the date it last changed. */
export const contentDates = (root = "."): Map<string, Date> =>
	new Map(
		readContent(root).flatMap(({ kind, slug, data }) => {
			const value = data.modified ?? data.date;
			const date = value instanceof Date || typeof value === "string" ? new Date(value) : null;
			return date && !Number.isNaN(date.getTime()) ? [[kind === "txt" ? postHref(slug) : demoHref(slug), date] as const] : [];
		}),
	);
