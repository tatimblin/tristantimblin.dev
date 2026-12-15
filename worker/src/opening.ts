// The /chat page's first paint, from the registry the Worker answers with:
// the opening (heading, words, first suggestions), the drawings a sticker
// may use, and the emoji row's keys (@whois/chat-protocol/voice). The page
// reads them from src/data/chat-opening.json at build, so
// it asks nothing to start and imports no Worker code. `bun run
// chat:opening` writes the file, and the agent card's (agent-card.ts);
// opening.test.ts fails while either is behind.

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { REGISTRY } from "./capabilities";
import { opening } from "./core/ask";
import { agentCardBody } from "./agent-card";

export const OPENING_FILE = fileURLToPath(new URL("../../src/data/chat-opening.json", import.meta.url).href);
/** The agent card, less its endpoint (agent-card.ts), for the site's
 *  /.well-known/agent-card.json. */
export const AGENT_CARD_FILE = fileURLToPath(new URL("../../src/data/chat-agent-card.json", import.meta.url).href);

export const agentCardText = () => `${JSON.stringify(agentCardBody(), null, "\t")}\n`;

/** The file's text: `{ events, stickers, emoji }`, pretty, one trailing newline. */
export async function openingText(): Promise<string> {
	const events = [];
	for await (const e of opening()) events.push(e);
	return `${JSON.stringify({ events, stickers: [...REGISTRY.stickers], emoji: REGISTRY.emojiKeys() }, null, "\t")}\n`;
}

if (import.meta.main) {
	writeFileSync(OPENING_FILE, await openingText());
	writeFileSync(AGENT_CARD_FILE, agentCardText());
	console.log("src/data/chat-opening.json and src/data/chat-agent-card.json written");
}
