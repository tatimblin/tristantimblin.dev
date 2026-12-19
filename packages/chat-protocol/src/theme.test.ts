import { describe, expect, test } from "bun:test";
import { View } from "./session";
import { contrast, contrastGrade, DEFAULT_THEME, derived, fixContrast, isDark, luminance, mix, PRESETS, sameTheme, Theme, themeVars, VAR_PATTERNS } from "./theme";

describe("the contrast math (WCAG 2)", () => {
	test("known pairs", () => {
		expect(luminance("#000000")).toBe(0);
		expect(luminance("#ffffff")).toBeCloseTo(1, 6);
		expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 6);
		expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 6);
		expect(contrast("#777777", "#777777")).toBe(1);
		// The usual reference values: #767676 is the lightest grey at 4.5:1 on white.
		expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
	});
	test("grades: AAA, AA, AA·lg, low", () => {
		expect([7.1, 4.5, 3, 2.9].map(contrastGrade)).toEqual(["AAA", "AA", "AA·lg", "low"]);
	});
	test("mixing in OKLab: the ends are the colours, the middle between them", () => {
		expect(mix("#2a3122", 1, "#eef0e2")).toBe("#2a3122");
		expect(mix("#2a3122", 0, "#eef0e2")).toBe("#eef0e2");
		const mid = luminance(mix("#000000", 0.5, "#ffffff"));
		expect(mid).toBeGreaterThan(0.1);
		expect(mid).toBeLessThan(0.3);
	});
});

describe("themeVars", () => {
	test("dark or light by the paper", () => {
		expect(isDark(PRESETS.night.paper)).toBe(true);
		for (const p of [PRESETS.paper, PRESETS.sky, PRESETS.matcha]) expect(isDark(p.paper)).toBe(false);
		expect(themeVars(PRESETS.night)).toMatchObject({ "color-scheme": "dark", "--whisper-blend": "screen", "--whisper-art-blend": "normal", "--whisper-art-show": "0.35", "--whisper-art-dim": "0.92" });
		expect(themeVars(PRESETS.sky)).toMatchObject({ "color-scheme": "light", "--whisper-blend": "multiply", "--whisper-art-blend": "multiply", "--whisper-art-show": "0", "--whisper-art-dim": "1" });
	});
	test("the five colours, the soft and line ones mixed from the ink into the paper; every value a hex or a fixed word", () => {
		const v = themeVars(PRESETS.matcha);
		expect(v["--whisper-paper"]).toBe("#eef0e2");
		expect(v["--whisper-ink"]).toBe("#2a3122");
		expect(v["--whisper-accent"]).toBe("#6f8f3a");
		expect(v["--whisper-soft"]).toBe(derived(PRESETS.matcha).soft);
		expect(v["--whisper-line"]).toBe(derived(PRESETS.matcha).line);
		// soft sits between ink and paper, nearer the ink; line near the paper.
		const L = (c: string) => luminance(c);
		expect(L(v["--whisper-soft"]!)).toBeGreaterThan(L(PRESETS.matcha.ink));
		expect(L(v["--whisper-soft"]!)).toBeLessThan(L(v["--whisper-line"]!));
		expect(L(v["--whisper-line"]!)).toBeLessThan(L(PRESETS.matcha.paper));
		// What the pre-paint script will accept, key for key.
		for (const t of [...Object.values(PRESETS), { paper: "#000000", ink: "#ffffff", accent: "#ff00ff" }]) {
			const vars = themeVars(t);
			expect(Object.keys(vars).sort()).toEqual(Object.keys(VAR_PATTERNS).sort());
			for (const [k, x] of Object.entries(vars)) expect(x, k).toMatch(new RegExp(VAR_PATTERNS[k]!));
		}
		expect("0.35x").not.toMatch(new RegExp(VAR_PATTERNS["--whisper-art-show"]!));
	});
});

describe("fixContrast", () => {
	test("the presets pass as they are", () => {
		for (const t of Object.values(PRESETS)) expect(fixContrast(t).theme).toEqual(t);
	});
	test("a faint ink becomes the better of near-black and near-white; a faint accent becomes the ink; never refused", () => {
		const light = fixContrast({ name: "fog", paper: "#e0e0e0", ink: "#c0c0c0", accent: "#d0d0d0", prompt: "lean" as const });
		expect(light.theme).toEqual({ name: "fog", paper: "#e0e0e0", ink: "#141414", accent: "#141414", prompt: "lean" });
		expect(light.contrast.ink).toBeGreaterThanOrEqual(4.5);
		expect(light.contrast.accent).toBe(light.contrast.ink);
		const dark = fixContrast({ paper: "#101010", ink: "#202020", accent: "#e0a95a" });
		expect(dark.theme).toEqual({ paper: "#101010", ink: "#f2f2f2", accent: "#e0a95a" });
		expect(dark.contrast.accent).toBeGreaterThanOrEqual(3);
		// A mid-grey paper: neither near colour reaches 4.5:1, so pure black.
		const grey = fixContrast({ paper: "#777777", ink: "#888888", accent: "#7a7a7a" });
		expect(contrast("#141414", "#777777")).toBeLessThan(4.5);
		expect(contrast("#f2f2f2", "#777777")).toBeLessThan(4.5);
		expect(grey.theme.ink).toBe("#000000");
		expect(grey.contrast.ink).toBeGreaterThanOrEqual(4.5);
		expect(grey.theme.accent).toBe("#000000");
		// A good ink with a faint accent: only the accent moves.
		expect(fixContrast({ ...PRESETS.paper, accent: "#efe9dc" }).theme).toEqual({ ...PRESETS.paper, accent: PRESETS.paper.ink });
	});
});

describe("the theme's shape", () => {
	test("hex lowercase #rrggbb, a short plain name, one of two prompts, nothing else", () => {
		expect(Theme.safeParse(DEFAULT_THEME).success).toBe(true);
		for (const bad of [{ paper: "#FFF" }, { paper: "#FFFFFF" }, { paper: "red" }, { ink: "#12345g" }, { name: "Matcha" }, { name: "" }, { name: "a".repeat(25) }, { name: "<b>" }, { name: " x" }, { prompt: "neon" }, { extra: 1 }])
			expect(Theme.safeParse({ ...DEFAULT_THEME, ...bad }).success, JSON.stringify(bad)).toBe(false);
		expect(View.safeParse({ theme: "night" }).success).toBe(false);
	});
	test("sameTheme is by value", () => {
		expect(sameTheme({ ...PRESETS.night }, PRESETS.night)).toBe(true);
		expect(sameTheme({ ...PRESETS.night, prompt: "rainbow" }, PRESETS.night)).toBe(false);
	});
});
