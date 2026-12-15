import { expect, test } from "bun:test";
import { REGISTRY } from "../capabilities";
import { legacyEmojiQuestion } from "./legacy-emoji";

test("an old tab's emoji questions still answer free; words aren't emoji", () => {
	expect(legacyEmojiQuestion("🚲")).toBe("how far have you biked?");
	expect(legacyEmojiQuestion("🏋 🔙")).toBeNull();
	expect(legacyEmojiQuestion("🎨🌙")).toBe("theme night");
	expect(legacyEmojiQuestion("bike")).toBeNull();
	for (const q of ["🚲", "🚲🔙", "🎧", "👋", "👋📍", "👋🔗", "🏋️", "🎬", "✍️", "🎨☁️", "🍵"]) expect(REGISTRY.isSuggestion(q, "2026-12-14")).toBe(true);
});
