import { describe, expect, test } from "bun:test";
import { clockText, sessionText, tookText } from "./status";

describe("the prompt's status line", () => {
	test("how long an answer took, as p10k says it", () => {
		expect(tookText(420)).toBe("0.4s");
		expect(tookText(9_940)).toBe("9.9s");
		expect(tookText(12_400)).toBe("12s");
	});
	test("the clock is 24-hour; the session a branch", () => {
		expect(clockText(new Date(2026, 11, 15, 7, 5))).toBe("07:05");
		expect(sessionText("Ab12Cd34Ef56Gh78Ij90Kl")).toBe("⎇ Ab12");
	});
});
