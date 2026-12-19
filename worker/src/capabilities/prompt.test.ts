import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { memoryLoader } from "../core/source";
import { sessionFor } from "../session/port";
import { memorySessions } from "../../test-support/memory-session";
import { DEFAULT_THEME, PRESETS } from "@whois/chat-protocol/theme";

const TODAY = "2026-12-14";
const load = memoryLoader(() => "");

describe("configure_prompt", () => {
	test("is an effect, not a topic", () => {
		expect(REGISTRY.topical.map((c) => c.name)).not.toContain("configure_prompt");
		expect(REGISTRY.tools(TODAY).map((t) => t.name)).toContain("configure_prompt");
	});
	test("takes one of the two styles, and nothing else", () => {
		expect(REGISTRY.call("configure_prompt", { style: "rainbow" }, TODAY)).not.toBeNull();
		expect(REGISTRY.call("configure_prompt", { style: "classic" }, TODAY)).toBeNull();
		expect(REGISTRY.call("configure_prompt", { style: "lean", accent: 76 }, TODAY)).toBeNull();
		expect(REGISTRY.call("configure_prompt", {}, TODAY)).toBeNull();
	});
	test("in a session: patches the theme's prompt, keeps its colours, and answers the theme card", async () => {
		const { ns, records } = memorySessions();
		const s = sessionFor(ns, undefined)!;
		await REGISTRY.run(REGISTRY.call("set_theme", { preset: "sky" }, TODAY)!, { load, today: TODAY, session: s.open });
		const o = await REGISTRY.run(REGISTRY.call("configure_prompt", { style: "rainbow" }, TODAY)!, { load, today: TODAY, session: s.open });
		expect(o.ok).toBe(true);
		expect(o.text).toBe("Prompt: rainbow. It stays on this link for 24 hours.");
		expect(o.widgets[0]!.kind).toBe("theme");
		expect(o.widgets[0]!.v).toBe(2);
		expect(o.widgets[0]!.data).toMatchObject({ theme: { ...PRESETS.sky, prompt: "rainbow" }, shared: true });
		expect([...records.values()][0]!.view.theme).toEqual({ ...PRESETS.sky, prompt: "rainbow" });
	});
	test("without a session it changes only the page that asked", async () => {
		const o = await REGISTRY.run(REGISTRY.call("configure_prompt", { style: "lean" }, TODAY)!, { load, today: TODAY });
		expect(o.text).toBe("Prompt: lean.");
		expect(o.widgets[0]!.data).toMatchObject({ theme: DEFAULT_THEME, shared: false, only: "prompt" });
	});
	test("free: p10k and prompt with a style; the bare p10k is the page's", () => {
		for (const q of ["p10k rainbow", "prompt lean", "Rainbow prompt?", "set the prompt to rainbow"]) expect(REGISTRY.isSuggestion(q, TODAY)).toBe(true);
		expect(REGISTRY.isSuggestion("p10k", TODAY)).toBe(false);
		expect(REGISTRY.isSuggestion("p10k configure", TODAY)).toBe(false);
	});
});
