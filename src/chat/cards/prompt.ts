// prompt@1 as DOM: list@1's shape, titled ~/.p10k.zsh: a Readout row per
// setting (its variable and its value), then, when it went to the session,
// how long its link keeps it. The page itself shows the prompt: the client applies the
// config when this card is drawn (look.ts).

import { readout } from "@whois/design-system/dom";
import { P10K_PATH, prompt, type PromptData } from "@whois/chat-protocol/cards/prompt";
import { p10kLines } from "@whois/chat-protocol/p10k";
import { SHARED_FOR } from "@whois/chat-protocol/session";
import { caption, renderer, widgetCard } from "./card";

/** The card as list@1's data: what the catalogue's build-time twin draws. */
export const promptAsList = (d: PromptData) => ({
	title: P10K_PATH,
	items: p10kLines(d).map((l) => ({ label: l.name, value: l.value })),
	...(d.shared ? { caption: SHARED_FOR } : {}),
});

export const promptCard = renderer(prompt, (d) => {
	const l = promptAsList(d);
	return widgetCard(l.title, readout(l.items, { empty: "none", newTab: true }), l.caption ? caption(l.caption) : null);
});
