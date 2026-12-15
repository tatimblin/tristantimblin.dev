// prompt@1 as DOM: theme@1's shape, the style as the headline, and when it
// went to the session, how long its link keeps it. The page itself shows
// the prompt: the client applies the style when this card is drawn (look.ts).

import { prompt } from "@whois/chat-protocol/cards/prompt";
import { SHARED_FOR } from "@whois/chat-protocol/session";
import { caption, headline, renderer, widgetCard } from "./card";

export const promptCard = renderer(prompt, (d) => widgetCard("prompt", headline(d.style), d.shared ? caption(SHARED_FOR) : null));
