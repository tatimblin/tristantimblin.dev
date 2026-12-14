import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { AGENT_CARD_FILE, agentCardText, OPENING_FILE, openingText } from "./opening";

test("src/data/chat-opening.json is the registry's opening: run `bun run chat:opening` when this fails", async () => {
	expect(readFileSync(OPENING_FILE, "utf8")).toBe(await openingText());
});

test("src/data/chat-agent-card.json is the registry's agent card: run `bun run chat:opening` when this fails", () => {
	expect(readFileSync(AGENT_CARD_FILE, "utf8")).toBe(agentCardText());
});
