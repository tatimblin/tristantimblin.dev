import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import mdx from '@astrojs/mdx';
import { unified } from '@astrojs/markdown-remark';
import { LANG_ALIAS, rehypePostSections, remarkPostCode, shikiPostCode } from './src/lib/mdx/post-sections.ts';
import { contentDates } from './src/lib/content-dates.ts';
import posts from './src/data/posts.json';
import type { Plugin } from 'vite';
import type { AstroIntegration } from 'astro';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Each post's and demo's last change, for its sitemap entry's lastmod.
const lastmod = contentDates();
// The unlisted posts' pathnames (the chat index marks them, and the build
// checks it against the collection), kept out of the sitemap like the lists.
const unlisted = new Set(posts.filter((e) => 'unlisted' in e && e.unlisted).map((e) => e.url));

// Each homepage widget's script (src/2026/widgets/<name>/client.ts, a lazy
// entry of src/2026/widgets/index.ts) is a chunk named after its widget,
// _astro/widget-<name>.<hash>.js, rather than one of eight "client" chunks:
// so a network panel, a budget or a test can tell which card loaded what.
// The chat's lazy card layer is _astro/chat-cards.<hash>.js, the name the
// budget and the specs find it by (src/chat/card-layer.ts).
// It renames the chunk and leaves the file name to Astro's own function.
const WIDGET_CLIENT = /\/src\/2026\/widgets\/([^/]+)\/client\.ts$/;
const CHAT_CARDS = /\/src\/chat\/cards\/index\.ts$/;
const widgetChunkNames: Plugin = {
	name: 'widget-chunk-names',
	apply: 'build',
	applyToEnvironment: (environment) => environment.name === 'client',
	outputOptions(options) {
		const base = options.chunkFileNames;
		if (typeof base !== 'function') return options;
		return {
			...options,
			chunkFileNames(chunk) {
				const widget = chunk.facadeModuleId?.match(WIDGET_CLIENT)?.[1];
				const name = widget ? `widget-${widget}` : chunk.moduleIds.some((id) => CHAT_CARDS.test(id)) ? 'chat-cards' : null;
				return base(name ? { ...chunk, name } : chunk);
			},
		};
	},
};

// The browser's build swaps zod/mini for zod-lite
// (packages/chat-protocol/src/zod-lite.ts says why). The same schemas run
// on it, with the same answers, for ~6 KB less. The prerender and the
// Worker keep zod. tests/chat-bundle.spec.ts checks no zod reaches a page.
const ZOD_LITE = fileURLToPath(new URL('./packages/chat-protocol/src/zod-lite.ts', import.meta.url));
const zodLite: Plugin = {
	name: 'zod-lite',
	enforce: 'pre',
	applyToEnvironment: (environment) => environment.name === 'client',
	resolveId: (id) => (id === 'zod/mini' ? ZOD_LITE : null),
	// A schema calling a zod/mini function zod-lite lacks is a warning to
	// Vite (an import that's undefined): make it fail the build instead.
	onLog(_level, log) {
		if (log.code === 'IMPORT_IS_UNDEFINED' && log.message.includes('zod-lite')) this.error(`zod-lite lacks a zod/mini function a schema uses: ${log.message}`);
	},
};

// The chat's client (src/chat/page.ts and what it imports) is a dynamic
// import, after the page's first paint (src/pages/index.astro). Found only
// when the page's script runs, it would cost a phone one more round trip to
// the chat being ready; a modulepreload of each of its chunks, at low
// priority, has them coming with the shell instead (on a throttled phone:
// the chat ready ~240 ms sooner, LCP ~130 ms later). Read from the dynamic
// imports' dependency lists Vite writes into the page's own scripts
// (`m.f=[...]`).
// tests/chat-bundle.spec.ts checks every chunk is preloaded.
const preloadLazy: AstroIntegration = {
	name: 'preload-lazy',
	hooks: {
		'astro:build:done': ({ dir }) => {
			const file = new URL('index.html', dir);
			const html = readFileSync(file, 'utf8');
			const deps = new Set<string>();
			for (const [, src] of html.matchAll(/<script type="module" src="\/(_astro\/[^"]+\.js)"/g)) {
				const js = readFileSync(new URL(src!, dir), 'utf8');
				for (const [, list] of js.matchAll(/m\.f=\[([^\]]*)\]/g)) for (const [, f] of list!.matchAll(/"([^"]+\.js)"/g)) deps.add(f!);
			}
			if (!deps.size) throw new Error('preload-lazy: index.html has no dynamic imports to preload');
			const links = [...deps].map((f) => `<link rel="modulepreload" href="/${f}" fetchpriority="low">`).join('');
			writeFileSync(file, html.replace('</head>', () => `${links}</head>`));
		},
	},
};

// https://astro.build/config
export default defineConfig({
	site: 'https://tristantimblin.dev',
	// Every page is a directory (dist/<page>/index.html), which Cloudflare Pages
	// serves at the slashed URL and 308s the bare one to. So the site links,
	// canonicalises and serves one form: with the slash. The hrefs come from
	// src/lib/blog.ts (postHref, tagHref, TXT_HREF).
	trailingSlash: 'always',
	vite: { plugins: [zodLite, widgetChunkNames] },
	markdown: {
		// Emit CSS-variable-driven token colors instead of a hardcoded theme, so
		// code blocks track the light/dark toggle and the design-system tokens.
		// The --astro-code-* variables are mapped to DS --token-* / surface tokens
		// in the design system's prose styles.
		// The transformer stamps each fence's `title="…"` meta on its <pre> as
		// data-title before Shiki drops the meta, for the sections plugin below
		// to read back (src/lib/mdx/post-sections.ts).
		shikiConfig: { theme: 'css-variables', langAlias: LANG_ALIAS, transformers: [shikiPostCode] },
		// The unified processor, which MDX inherits, carrying the two plugins
		// that cut a /txt post into sections at each h2 for the ruled page
		// (src/lib/mdx/post-sections.ts). Both do nothing outside
		// src/content/txt. The remark half only moves a title written without
		// a language back into the fence's meta; the rehype half runs after
		// Shiki and before the tag → component mapping, and makes the cut. (Astro 7's
		// `markdown.remarkPlugins` / `rehypePlugins` and the same options on
		// `mdx({...})` are deprecated in favour of this.)
		processor: unified({
			remarkPlugins: [remarkPostCode],
			rehypePlugins: [rehypePostSections],
		}),
	},
	integrations: [
		// MDX for the /txt posts: lets each post map markdown elements (p, h2,
		// a, …) onto @whois/design-system components via <Content components={…}/>.
		mdx(),
		preloadLazy,
		// Keep noindex pages out of the sitemap: the /txt tag lists (thin
		// archive — /txt and the posts carry the content), and the
		// workbench, /design-system, the 2026 homepage, and unlisted posts.
		sitemap({
			filter: (page) => {
				const { pathname } = new URL(page);
				return (
					!pathname.startsWith('/txt/tag/') &&
					!pathname.startsWith('/design-system/') &&
					!pathname.startsWith('/2026/') &&
					!unlisted.has(pathname)
				);
			},
			// A post or demo carries its `modified` (else `date`) as lastmod;
			// the other pages have no content date and go without.
			serialize: (item) => {
				const date = lastmod.get(new URL(item.url).pathname);
				return date ? { ...item, lastmod: date.toISOString() } : item;
			},
		}),
	],
});
