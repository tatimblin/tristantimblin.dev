import { describe, expect, test } from "bun:test";
import { DEFAULT_THEME, PRESETS } from "@whois/chat-protocol/theme";
import { REGISTRY } from ".";
import { memoryLoader } from "../core/source";
import { sessionFor } from "../session/port";
import { memorySessions } from "../../test-support/memory-session";
import { parseTheme } from "./theme";
import type { ToolCall } from "../core/capability";

const TODAY = "2026-12-14";
const load = memoryLoader(() => "");
const LATTE = { preset: "custom", name: "Matcha Latte", paper: "#EEF0E2", ink: "#2a3122", accent: "#6f8f3a", prompt: "rainbow" };

describe("set_theme", () => {
	test("is an effect, not a topic: not in the opening, help or the prompt's topics", () => {
		expect(REGISTRY.topical.map((c) => c.name)).not.toContain("set_theme");
		expect(REGISTRY.topics()).not.toContain("the page's colours");
		expect(REGISTRY.tools(TODAY).map((t) => t.name)).not.toContain("set_theme");
	});
	test("the site tool's theme view: in as set_theme, its other views' fields left out, and back", () => {
		const u = REGISTRY.use("site", { view: "theme", preset: "night", question: "", quotes: [] }, TODAY, "x");
		expect(u).toEqual({ call: REGISTRY.call("set_theme", { preset: "night" }, TODAY, "x")! });
		const back = REGISTRY.toolUse((u as { call: ToolCall }).call)!;
		expect(back).toMatchObject({ name: "site", input: { view: "theme", preset: "night" }, id: "x" });
		expect(REGISTRY.use(back.name, back.input, TODAY, "x")).toEqual(u);
		expect(REGISTRY.use("set_theme", { preset: "night" }, TODAY)).toBeNull();
		// Its description makes it a request to change the page, never a question about it.
		expect(REGISTRY.tools(TODAY).find((t) => t.name === "site")!.description).toMatch(/only when the visitor asks to change the look .+never to answer a question about it/);
	});
	test("a preset, or a whole palette: never half of one, never both, nothing extra", () => {
		expect(REGISTRY.call("set_theme", { preset: "night" }, TODAY)).not.toBeNull();
		expect(REGISTRY.call("set_theme", LATTE, TODAY)).not.toBeNull();
		expect(REGISTRY.call("set_theme", { preset: "neon" }, TODAY)).toBeNull();
		expect(REGISTRY.call("set_theme", { preset: "sky", extra: 1 }, TODAY)).toBeNull();
		// A named preset ignores the palette's fields; custom needs all of them.
		expect(REGISTRY.call("set_theme", { preset: "sky", name: "", paper: "", ink: "", accent: "", prompt: "keep" }, TODAY)).not.toBeNull();
		expect(REGISTRY.call("set_theme", { preset: "custom", name: "half", paper: "#ffffff" }, TODAY)).toBeNull();
		expect(REGISTRY.call("set_theme", { ...LATTE, name: "" }, TODAY)).toBeNull();
		expect(REGISTRY.call("set_theme", { ...LATTE, name: " -x" }, TODAY)).toBeNull();
		expect(REGISTRY.call("set_theme", { name: "half", paper: "#ffffff" }, TODAY)).toBeNull();
		expect(REGISTRY.call("set_theme", {}, TODAY)).toBeNull();
		// Only hex reaches CSS, only the closed charset the name.
		expect(REGISTRY.call("set_theme", { ...LATTE, paper: "red" }, TODAY)).toBeNull();
		expect(REGISTRY.call("set_theme", { ...LATTE, accent: "#6f8f3a; background: url(x)" }, TODAY)).toBeNull();
		expect(REGISTRY.call("set_theme", { ...LATTE, name: "<b>latte</b>" }, TODAY)).toBeNull();
	});
	test("a palette with a prompt: lowercased, stored, broadcast once, and its card says so", async () => {
		const told: unknown[] = [];
		const { ns, records } = memorySessions({ now: () => Date.now() }, (v) => told.push(v));
		const s = sessionFor(ns, undefined)!;
		const o = await REGISTRY.run(REGISTRY.call("set_theme", LATTE, TODAY)!, { load, today: TODAY, session: s.open });
		expect(o.ok).toBe(true);
		expect(o.text).toBe("Switched to matcha latte. It stays on this link for 24 hours.");
		const theme = { name: "matcha latte", paper: "#eef0e2", ink: "#2a3122", accent: "#6f8f3a", prompt: "rainbow" };
		expect([...records.values()][0]!.view.theme).toEqual(theme);
		expect(told).toHaveLength(1);
		expect(o.widgets[0]!.kind).toBe("theme");
		expect(o.widgets[0]!.v).toBe(2);
		expect(o.widgets[0]!.data).toMatchObject({ theme, shared: true });
		expect(o.widgets[0]!.text).toBe("theme: matcha latte (paper #eef0e2, ink #2a3122, accent #6f8f3a, prompt rainbow), on this link for 24 hours");
	});
	test("a preset keeps the session's prompt; a palette too low in contrast is fixed, not refused", async () => {
		const { ns, records } = memorySessions();
		const s = sessionFor(ns, undefined)!;
		await REGISTRY.run(REGISTRY.call("set_theme", { preset: "keep", prompt: "rainbow" }, TODAY)!, { load, today: TODAY, session: s.open });
		await REGISTRY.run(REGISTRY.call("set_theme", { preset: "night" }, TODAY)!, { load, today: TODAY, session: s.open });
		expect([...records.values()][0]!.view.theme).toEqual({ ...PRESETS.night, prompt: "rainbow" });
		const o = await REGISTRY.run(REGISTRY.call("set_theme", { preset: "custom", name: "fog", paper: "#dddddd", ink: "#cccccc", accent: "#d0d0d0", prompt: "keep" }, TODAY)!, { load, today: TODAY, session: s.open });
		expect(o.ok).toBe(true);
		expect([...records.values()][0]!.view.theme).toEqual({ name: "fog", paper: "#dddddd", ink: "#141414", accent: "#141414", prompt: "rainbow" });
	});
	test("without a session it changes only the page that asked, and only the palette unless a style was given", async () => {
		const o = await REGISTRY.run(REGISTRY.call("set_theme", { preset: "paper" }, TODAY)!, { load, today: TODAY });
		expect(o.text).toBe("Back to paper.");
		expect(o.widgets[0]!.data).toMatchObject({ theme: PRESETS.paper, shared: false, only: "palette" });
		const r = await REGISTRY.run(REGISTRY.call("set_theme", LATTE, TODAY)!, { load, today: TODAY });
		expect(r.widgets[0]!.data).not.toHaveProperty("only");
	});
	test("keep: the prompt alone, in a session keeping its colours, and answers the theme card", async () => {
		expect(REGISTRY.call("set_theme", { preset: "keep" }, TODAY)).toBeNull();
		expect(REGISTRY.call("set_theme", { preset: "keep", prompt: "classic" }, TODAY)).toBeNull();
		const { ns, records } = memorySessions();
		const s = sessionFor(ns, undefined)!;
		await REGISTRY.run(REGISTRY.call("set_theme", { preset: "sky" }, TODAY)!, { load, today: TODAY, session: s.open });
		const o = await REGISTRY.run(REGISTRY.call("set_theme", { preset: "keep", prompt: "rainbow" }, TODAY)!, { load, today: TODAY, session: s.open });
		expect(o.text).toBe("Prompt: rainbow. It stays on this link for 24 hours.");
		expect(o.widgets[0]!.data).toMatchObject({ theme: { ...PRESETS.sky, prompt: "rainbow" }, shared: true });
		expect([...records.values()][0]!.view.theme).toEqual({ ...PRESETS.sky, prompt: "rainbow" });
		// Without a session, only the page that asked, and only its prompt.
		const p = await REGISTRY.run(REGISTRY.call("set_theme", { preset: "keep", prompt: "lean" }, TODAY)!, { load, today: TODAY });
		expect(p.text).toBe("Prompt: lean.");
		expect(p.widgets[0]!.data).toMatchObject({ theme: DEFAULT_THEME, shared: false, only: "prompt" });
	});
	test("configure_prompt is gone: its stored calls replay as set_theme's", () => {
		expect(REGISTRY.tools(TODAY).map((t) => t.name)).not.toContain("configure_prompt");
		const back = REGISTRY.toolUse({ name: "configure_prompt", input: { style: "rainbow" }, id: "x" })!;
		expect(back).toEqual({ name: "site", input: { view: "theme", preset: "keep", prompt: "rainbow" }, id: "x" });
		expect(REGISTRY.use(back.name, back.input, TODAY)).toMatchObject({ call: { name: "set_theme", input: { preset: "keep", prompt: "rainbow" } } });
	});
	test("a custom palette that doesn't fit says why, for the model", () => {
		const theme = (i: Record<string, unknown>) => REGISTRY.use("site", { view: "theme", ...i }, TODAY);
		expect(theme({ preset: "custom", name: "x" })).toMatchObject({ error: expect.stringContaining("custom needs a name") });
		expect(theme({ ...LATTE, paper: "red" })).toMatchObject({ error: expect.stringMatching(/^paper: /) });
		expect(theme(LATTE)).toHaveProperty("call");
		expect(REGISTRY.use("site", { view: "colours", preset: "night" }, TODAY)).toEqual({ error: "view: one of writing, quote, theme" });
	});
	test("no union-typed parameters: strict tool use caps them across every tool", () => {
		const t = REGISTRY.tools(TODAY).find((x) => x.name === "site")!;
		expect(JSON.stringify(t.input_schema)).not.toContain("anyOf");
		expect(JSON.stringify(t.input_schema)).not.toContain("null");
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
		expect(parseTheme("make it matcha latte")).toBeNull();
		expect(REGISTRY.isSuggestion("theme night", TODAY)).toBe(true);
	});
	test("free: p10k and prompt with a style; the bare p10k is the page's", () => {
		for (const q of ["p10k rainbow", "prompt lean", "Rainbow prompt?", "set the prompt to rainbow"]) expect(REGISTRY.isSuggestion(q, TODAY)).toBe(true);
		expect(REGISTRY.suggestion("p10k rainbow", TODAY)).toEqual({ id: "prompt.set", calls: [REGISTRY.call("set_theme", { preset: "keep", prompt: "rainbow" }, TODAY)!] });
		expect(REGISTRY.isSuggestion("p10k", TODAY)).toBe(false);
		expect(REGISTRY.isSuggestion("p10k configure", TODAY)).toBe(false);
	});
});
