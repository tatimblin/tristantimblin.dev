// Pure pieces of the /chat transcript, kept apart from the DOM so they can be
// unit tested without a browser.

import type { ToolEvent } from "@whois/chat-protocol/events";
import { isHttpsUrl } from "@whois/chat-protocol/url";

/** The line that shows a tool ran: "▸ rides(verb: stats, by: day)". */
export function toolLine(e: Pick<ToolEvent, "name" | "args">): string {
	const args = Object.entries(e.args)
		.map(([k, v]) => `${k}: ${Array.isArray(v) ? `[${v.join(", ")}]` : v}`)
		.join(", ");
	return `▸ ${e.name}(${args})`;
}

/** Parts said one after another, as sentences: each ends with a period
 *  unless it already ends a sentence, so a widget's "rides: 12" doesn't run
 *  into the words after it. */
export const sentences = (parts: string[]) => parts.map((w) => (/[.!?…]["'”’)\]]*$/.test(w) ? w : `${w}.`)).join(" ");

/** Only absolute https links are drawn: the protocol's rule. */
export const safeHref = (href: string | undefined) => (isHttpsUrl(href) ? href : undefined);

/** A link to this site (a post, a demo): it opens in the same tab. */
export const onSite = (href: string) => /^https:\/\/(?:www\.)?tristantimblin\.dev(?:[/?#]|$)/.test(href);

/** `text` as the words and spaces it's typed in, so a paragraph appears a
 *  word at a time: "I rode 4 mi" → ["I", " ", "rode", " ", "4", " ", "mi"]. */
export const typingChunks = (text: string) => text.split(/(\s+)/).filter(Boolean);

/** A bounded list of questions asked, oldest first, walked with ↑ and ↓ the
 *  way a shell's history is. `up` and `down` return what the input should
 *  show; at the bottom that's whatever was being typed before ↑. */
export function history(max = 50) {
	const items: string[] = [];
	let at = 0;
	let draft = "";
	return {
		push(q: string) {
			if (q && items[items.length - 1] !== q) items.push(q);
			if (items.length > max) items.shift();
			at = items.length;
		},
		up(current: string): string | null {
			if (!at) return null;
			if (at === items.length) draft = current;
			return items[--at]!;
		},
		down(): string | null {
			if (at >= items.length) return null;
			at++;
			return at === items.length ? draft : items[at]!;
		},
	};
}

/** The longest line a card's bottom rule takes on a phone (./cards/frame.ts); a longer one stays in the card. */
export const FOOT_MAX = 38;
