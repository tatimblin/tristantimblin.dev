// writing@1 as DOM: one row a post on a two-column grid, its month in a
// fixed column on the left and its title beside it, a link that reads the
// post here as a sheet over the chat (at the line, when the row has one).
// A row's line sits under its title in a Blockquote: the line in italics,
// the sentence after it lighter.

import { anchor, blockquote, body, h, mono } from "@whois/design-system/dom";
import { writing } from "@whois/chat-protocol/cards/writing";
import { monthYear } from "@whois/chat-protocol/format";
import { safeHref } from "../format";
import { articlePath } from "../sheet";
import { renderer, widgetCard } from "./card";

export const writingCard = renderer(writing, (d) =>
	widgetCard(
		d.title,
		h(
			"ol",
			{ class: "chat-writing" },
			...d.rows.map((r) => {
				const href = (r.slug && articlePath({ slug: r.slug, anchor: r.anchor, text: r.line })) || safeHref(r.href);
				return h(
					"li",
					{ class: "chat-writing__row" },
					mono({ as: "time", datetime: r.date, variant: "text", tone: "secondary", class: "chat-writing__date" }, monthYear(r.date)),
					h(
						"div",
						{ class: "chat-writing__post" },
						body({ as: "span" }, href ? anchor({ href }, r.title) : r.title),
						r.line
							? blockquote(
									{ class: "chat-writing__quote" },
									body({}, h("em", { class: "chat-writing__line" }, r.line), r.next ? h("span", { class: "chat-writing__next" }, ` ${r.next}`) : null),
								)
							: null,
					),
				);
			}),
		),
	),
);
