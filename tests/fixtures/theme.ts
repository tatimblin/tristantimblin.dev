import { PRESETS, themeVars, type Theme } from "@whois/chat-protocol/theme";
import type { Page } from "@playwright/test";

/**
 * The site's theme, for the specs: saved as /chat saves it
 * (src/chat/theme-page.ts: localStorage "theme", `{ theme }`), which the
 * painter in Layout.astro puts on <html> as three registered colours.
 */

export { PRESETS };

/** An invented dark palette and a light one, as the model might make. */
export const JAZZ: Theme = { name: "jazz", paper: "#14111c", ink: "#ece4d4", accent: "#d9a441", prompt: "rainbow" };
export const PINK: Theme = { name: "pink", paper: "#fbe8ef", ink: "#3a1f2b", accent: "#d6336c", prompt: "lean" };

/** Saves `t` before the page's first script runs, on every load. */
export const saveTheme = (page: Page, t: Theme) =>
	page.addInitScript((v) => localStorage.setItem("theme", v), JSON.stringify({ theme: t }));

/** Paints `t` on <html> as the painter does, with nothing saved. */
export const paint = (page: Page, t: Theme) =>
	page.evaluate((vars) => {
		for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
	}, themeVars(t));

/** "#rrggbb" as getComputedStyle serialises a colour: "rgb(r, g, b)". */
export const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;

/** One of the three theme colours as <html> computes it, as rgb(). */
export const themeColour = (page: Page, name: "paper" | "ink" | "accent" = "paper") =>
	page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(`--theme-${n}`).trim(), name);
