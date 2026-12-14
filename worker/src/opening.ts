// The /chat page's first paint, from the registry the Worker answers with:
// the opening (heading, words, first suggestions) and the drawings a sticker
// may use. The page reads them from src/data/chat-opening.json at build, so
// it asks nothing to start and imports no Worker code. `bun run
// chat:opening` writes the file; opening.test.ts fails while it's behind.

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { REGISTRY } from "./capabilities";
import { opening } from "./core/ask";

export const OPENING_FILE = fileURLToPath(new URL("../../src/data/chat-opening.json", import.meta.url).href);

/** The file's text: `{ events, stickers }`, pretty, one trailing newline. */
export async function openingText(): Promise<string> {
	const events = [];
	for await (const e of opening()) events.push(e);
	return `${JSON.stringify({ events, stickers: [...REGISTRY.stickers] }, null, "\t")}\n`;
}

if (import.meta.main) {
	writeFileSync(OPENING_FILE, await openingText());
	console.log("src/data/chat-opening.json written");
}
