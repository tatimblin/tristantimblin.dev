// theme@1 as DOM: the preset as the headline, and when it went to the
// session, how long its link keeps it. The page itself is the swatch: the
// client applies the preset when this card is drawn (look.ts).

import { theme } from "@whois/chat-protocol/cards/theme";
import { SHARED_FOR } from "@whois/chat-protocol/session";
import { caption, headline, renderer, widgetCard } from "./card";

export const themeCard = renderer(theme, (d) => widgetCard("theme", headline(d.preset), d.shared ? caption(SHARED_FOR) : null));
