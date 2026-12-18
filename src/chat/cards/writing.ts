// writing@1 as DOM: the entries card (./entries.ts) with a post a row, its
// month (or its own `lead`, a read count) as the lead, its title a link that reads the post here as a sheet
// over the chat (at the line, when the row has one).

import { writing } from "@whois/chat-protocol/cards/writing";
import { monthYear } from "@whois/chat-protocol/format";
import { renderer, widgetCard } from "./card";
import { entryList } from "./entries";

export const writingCard = renderer(writing, (d) =>
	widgetCard(
		d.title,
		entryList(
			d.rows.map((r) => ({ ...r, lead: r.lead ?? monthYear(r.date) })),
			{ newTab: false },
		),
	),
);
