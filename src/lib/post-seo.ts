/**
 * A post's head: what PostLayout (/txt/<slug>/) hands Layout's Seo.
 *
 * The social card: `image` when the post names one, else the hero, as one
 * JPEG at the source's size, the format every crawler reads. With neither,
 * the site's default card (Seo).
 */
import { getImage } from "astro:assets";
import { readingStats } from "./blog";
import type { Post } from "./posts";

export async function postSeo(post: Post) {
	const { title, excerpt: description, tags, date, modified, image, imageAlt, canonical, hero } = post.data;
	const card = image ?? hero?.src ?? null;
	const ogImage = card ? (await getImage({ src: card, format: "jpg" })).src : undefined;
	return {
		type: "article" as const,
		title,
		description,
		image: ogImage,
		imageAlt: imageAlt ?? (image ? undefined : hero?.alt),
		canonical: canonical ?? undefined,
		publishDate: date,
		modifiedDate: modified,
		tags,
		wordCount: readingStats(post.body).words,
	};
}
