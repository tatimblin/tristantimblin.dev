// theme@1 as DOM: the preset as the headline, and when it went to the
// session, how long its link keeps it. The page itself is the swatch: the
// client applies the preset when this card is drawn (look.ts).

import { theme } from "@whois/chat-protocol/cards/theme";
import { caption, headline, renderer, widgetCard } from "./card";

/** What a shared change's caption says. */
export const SHARED = "on this link for 24 hours";

export const themeCard = renderer(theme, (d) => widgetCard("theme", headline(d.preset), d.shared ? caption(SHARED) : null));
