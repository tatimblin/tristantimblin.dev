import { describe, expect, test } from "bun:test";
import { DEFAULT_PROMPT } from "@whois/chat-protocol/session";
import { REGISTRY } from ".";
import { memoryLoader } from "../core/source";
import { sessionFor } from "../session/port";
import { memorySessions } from "../../test-support/memory-session";

const TODAY = "2026-12-14";
const load = memoryLoader(() => "");

describe("configure_prompt", () => {
	test("is an effect, not a topic", () => {
		expect(REGISTRY.topical.map((c) => c.name)).not.toContain("configure_prompt");
		expect(REGISTRY.tools(TODAY).map((t) => t.name)).toContain("configure_prompt");
	});
	test("takes only the four settings", () => {
		expect(REGISTRY.call("configure_prompt", { style: "rainbow", accent: 76 }, TODAY)).not.toBeNull();
		expect(REGISTRY.call("configure_prompt", { accent: null }, TODAY)).not.toBeNull();
		expect(REGISTRY.call("configure_prompt", { lines: 3 }, TODAY)).toBeNull();
		expect(REGISTRY.call("configure_prompt", { accent: 256 }, TODAY)).toBeNull();
		expect(REGISTRY.call("configure_prompt", { colour: "red" }, TODAY)).toBeNull();
	});
	test("in a session: merged into what's kept, shared, the whole config on its card", async () => {
		const { ns, records } = memorySessions();
		const s = sessionFor(ns, undefined)!;
		const run = (input: Record<string, unknown>) => REGISTRY.run(REGISTRY.call("configure_prompt", input, TODAY)!, { load, today: TODAY, session: s.open });
		await run({ style: "rainbow" });
		const o = await run({ lines: 1, accent: 208 });
		expect(o.ok).toBe(true);
		expect(o.text).toBe("Prompt: rainbow, one line, transient on, ❯ in colour 208. It stays on this link for 24 hours.");
		expect(o.widgets[0]!.kind).toBe("prompt");
		expect(o.widgets[0]!.data).toMatchObject({ style: "rainbow", lines: 1, transient: true, accent: 208, shared: true });
		expect(o.widgets[0]!.text).toContain("typeset -g POWERLEVEL9K_PROMPT_CHAR_OK_VIINS_FOREGROUND=208");
		expect([...records.values()][0]!.view.prompt).toEqual({ ...DEFAULT_PROMPT, style: "rainbow", lines: 1, accent: 208 });
	});
	test("without a session it changes only the page that asked", async () => {
		const o = await REGISTRY.run(REGISTRY.call("configure_prompt", { transient: false }, TODAY)!, { load, today: TODAY });
		expect(o.text).toBe("Prompt: lean, two lines, transient off, ❯ in the theme's accent.");
		expect(o.widgets[0]!.data).toEqual({ ...DEFAULT_PROMPT, transient: false, shared: false });
	});
	test("free: typeset lines and p10k configure with flags; the bare wizard isn't", () => {
		expect(REGISTRY.isSuggestion("typeset -g POWERLEVEL9K_PROMPT_CHAR_OK_VIINS_FOREGROUND=208", TODAY)).toBe(true);
		expect(REGISTRY.isSuggestion("typeset -g POWERLEVEL9K_TRANSIENT_PROMPT=off; typeset -g POWERLEVEL9K_STYLE=rainbow", TODAY)).toBe(true);
		expect(REGISTRY.isSuggestion("p10k configure --style rainbow --lines 1 --transient off --accent 76", TODAY)).toBe(true);
		expect(REGISTRY.isSuggestion("p10k configure", TODAY)).toBe(false);
		expect(REGISTRY.isSuggestion("typeset -g POWERLEVEL9K_DIR_FOREGROUND=31", TODAY)).toBe(false);
	});
});
