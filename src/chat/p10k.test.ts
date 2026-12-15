import { describe, expect, test } from "bun:test";
import { configureCommand, parseConfigure } from "@whois/chat-protocol/p10k";
import { PromptConfig } from "@whois/chat-protocol/session";
import { QUESTIONS } from "./p10k";
import { isCat } from "./client";

describe("the p10k wizard", () => {
	test("asks each setting once, its keys apart", () => {
		expect(QUESTIONS.map((q) => q.setting).sort()).toEqual(Object.keys(PromptConfig.shape).sort());
		for (const q of QUESTIONS) {
			const keys = q.choices.map((c) => c.key);
			expect(new Set(keys).size).toBe(keys.length);
			expect(keys).not.toContain("q");
		}
	});
	test("every set of answers is a command the Worker takes", () => {
		for (const q of QUESTIONS)
			for (const c of q.choices) {
				const answers = { [q.setting]: c.value };
				expect(parseConfigure(configureCommand(answers))).toEqual(answers);
			}
	});
	test("cat ~/.p10k.zsh, spaced any way", () => {
		expect(isCat("cat ~/.p10k.zsh")).toBe(true);
		expect(isCat("  cat   ~/.p10k.zsh ")).toBe(true);
		expect(isCat("cat ~/.zshrc")).toBe(false);
	});
});
