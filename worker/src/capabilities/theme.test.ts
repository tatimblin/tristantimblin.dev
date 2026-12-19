import { describe, expect, test } from "bun:test";
import { REGISTRY } from ".";
import { memoryLoader } from "../core/source";
import { sessionFor } from "../session/port";
import { memorySessions } from "../../test-support/memory-session";
import { parseTheme } from "./theme";

const TODAY = "2026-12-14";
const load = memoryLoader(() => "");

describe("set_theme", () => {
	test("is an effect, not a topic: not in the opening, help or the prompt's topics", () => {
		expect(REGISTRY.topical.map((c) => c.name)).not.toContain("set_theme");
		expect(REGISTRY.topics()).not.toContain("the page's colours");
		expect(REGISTRY.tools(TODAY).map((t) => t.name)).toContain("set_theme");
	});
	test("a closed set of presets", () => {
		expect(REGISTRY.call("set_theme", { preset: "night" }, TODAY)).not.toBeNull();
		expect(REGISTRY.call("set_theme", { preset: "neon" }, TODAY)).toBeNull();
		expect(REGISTRY.call("set_theme", { preset: "sky", extra: 1 }, TODAY)).toBeNull();
	});
	test("in a session: kept there, shared, and its card says so", async () => {
		const { ns, records } = memorySessions();
		const s = sessionFor(ns, undefined)!;
		const o = await REGISTRY.run(REGISTRY.call("set_theme", { preset: "night" }, TODAY)!, { load, today: TODAY, session: s.open });
		expect(o.ok).toBe(true);
		expect(o.text).toBe("Switched to night. It stays on this link for 24 hours.");
		expect(o.widgets[0]!.kind).toBe("theme");
		expect(o.widgets[0]!.data).toMatchObject({ preset: "night", shared: true });
		expect([...records.values()][0]!.view.theme).toBe("night");
		expect(o.facts).toEqual(["night", "24"]);
	});
	test("without a session it changes only the page that asked", async () => {
		const o = await REGISTRY.run(REGISTRY.call("set_theme", { preset: "paper" }, TODAY)!, { load, today: TODAY });
		expect(o.text).toBe("Back to paper.");
		expect(o.widgets[0]!.data).toEqual({ preset: "paper", shared: false });
	});
	test("free questions: named presets, dark, reset and clear", () => {
		expect(parseTheme("theme night")).toEqual({ preset: "night" });
		// The help tree's question for the paint.
		expect(parseTheme("switch to night")).toEqual({ preset: "night" });
		expect(parseTheme("switch to the moon")).toBeNull();
		expect(parseTheme("Set the theme to sky.")).toEqual({ preset: "sky" });
		expect(parseTheme("change colours to matcha")).toEqual({ preset: "matcha" });
		expect(parseTheme("dark mode")).toEqual({ preset: "night" });
		expect(parseTheme("reset the theme")).toEqual({ preset: "paper" });
		expect(parseTheme("clear theme")).toEqual({ preset: "paper" });
		expect(parseTheme("theme reset")).toEqual({ preset: "paper" });
		expect(parseTheme("clear")).toBeNull();
		expect(parseTheme("what theme is this")).toBeNull();
		expect(REGISTRY.isSuggestion("theme night", TODAY)).toBe(true);
	});
});
