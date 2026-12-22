// topics@1 as DOM: the help and shrug answers' tree, as terminal output,
// not a boxed card. The shrug's 404 line ("404" in the accent, the slug
// dim), "tristan/", then a list: each topic a row of its tree glyph, emoji,
// one-word name and grey brief, and under it its question, a button that
// asks it. The glyphs, emoji and the bar are decoration, hidden from a
// screen reader, which hears a list of "rides: Bay Wheels trips…" with a
// button each. On a narrow screen the briefs and questions wrap in their
// own column (chat.css), so nothing scrolls sideways.

import { h, visuallyHidden } from "@whois/design-system/dom";
import { MISSING_TAIL, progressBar, progressLine, TopicsData } from "@whois/chat-protocol/cards/topics";
import type { Act } from "../dom";
import { byPointer } from "../dom";
import { renderer } from "./card";

const glyph = (text: string) => h("span", { class: "chat-topics__glyph", "aria-hidden": "true" }, text);

function missing(m: NonNullable<TopicsData["missing"]>): HTMLElement {
	const code = h("span", { class: "chat-topics__code" }, "404");
	return m.slug
		? h("p", { class: "chat-topics__404" }, code, " ", h("span", { class: "chat-topics__slug" }, m.slug), ` not found. ${MISSING_TAIL}`)
		: h("p", { class: "chat-topics__404" }, code, " · that part of me hasn't uploaded yet.");
}

export function drawTopics(d: TopicsData, act?: Act): HTMLElement {
	const last = d.items.length - 1;
	const rows = d.items.map((it, i) => {
		const ask = h("button", { type: "button", class: "chat-topics__link" }, it.ask);
		if (act) ask.addEventListener("click", (e) => act({ type: "ask", prompt: it.ask }, byPointer(e) ? ask : undefined));
		return h(
			"li",
			{ class: "chat-topics__item" },
			glyph(i === last ? "└──" : "├──"),
			h("span", { class: "chat-topics__emoji", "aria-hidden": "true" }, it.emoji),
			h("span", { class: "chat-topics__name" }, it.name, visuallyHidden({ as: "span" }, ":")),
			h("span", { class: "chat-topics__brief" }, it.brief),
			glyph(i === last ? "" : "│"),
			h("span", { class: "chat-topics__ask" }, glyph("└── "), ask),
		);
	});
	return h(
		"div",
		{ class: "chat-topics" },
		d.missing ? missing(d.missing) : null,
		h("p", { class: "chat-topics__root", "aria-hidden": "true" }, "tristan/"),
		h("ul", { class: "chat-topics__tree", "aria-label": "what I know so far" }, ...rows),
		h("p", { class: "chat-topics__progress" }, h("span", { class: "chat-topics__bar", "aria-hidden": "true" }, progressBar(d.known)), " ", progressLine(d)),
	);
}

export const topicsCard = renderer("topics@1", TopicsData, (d, _text, act) => drawTopics(d, act));
