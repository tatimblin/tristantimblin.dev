// set_theme: changes how the site looks (the page saves the theme for every
// page of it, src/chat/theme-page.ts). A theme is a palette
// (@whois/chat-protocol/theme): a name, three colours (paper, ink, accent)
// and the prompt line's style; the page works out the rest. The model
// names one of four presets (paper, the default, and night, sky and
// matcha), or makes one up for a look described in words ("a
// matcha-themed website"): its own colours, a short name, rainbow for a
// loud look and lean for a calm one. Or it keeps the colours and changes
// only the prompt line, between its two Powerlevel10k looks (lean, the
// default: plain text over the ❯ line; rainbow: coloured segments): what
// configure_prompt did, whose stored calls replay as this (`was`).
//
// The first tool that does something rather than tell something
// (`effect: "view"`): it changes the session's view (worker/src/session/),
// so every page open on the session's link, and an agent working in it,
// sees the same look until the session expires, a day after its last
// change. Without a session (no binding), the theme card still changes
// the page that asked, and nothing is kept.
//
// Every theme goes through `commitTheme`, here and in the theme card's
// edits (PUT /session/<id>/theme, handler.ts): the contrast fixed first
// (fixContrast never refuses, it swaps a faint ink or accent), then the
// session changed. One road, so a tool and a hand-edit can't drift.
//
// "clear" and "reset" are paper. Typing `clear` alone is the page's own
// command (a new conversation; the look stays), never this tool.
//
// Free: the presets by name ("theme night"), and the prompt by style ("p10k
// rainbow", "prompt lean", "rainbow prompt", "set the prompt to lean"). The
// page's bare `p10k` switches to the other look by asking one of these
// (src/chat/client.ts).

import { z } from "zod";
import { SESSION_TTL_HOURS as HOURS, type SessionView, type ViewPatch } from "@whois/chat-protocol/session";
import { DEFAULT_THEME, fixContrast, NAME, PRESET_NAMES, PRESETS, PROMPT_STYLES, type Palette, type PresetName, type PromptStyle, type Theme } from "@whois/chat-protocol/theme";
import { theme } from "@whois/chat-protocol/cards";
import { themeData, type ThemeData } from "@whois/chat-protocol/cards/theme";
import { defineCapability } from "../core/capability";

/** A colour as the model writes it: `#rrggbb`, either case, or "" with a
 *  named preset. */
const hex = (what: string) =>
	z
		.string()
		.regex(/^(#[0-9a-fA-F]{6})?$/)
		.default("")
		.describe(`custom only: ${what}, as #rrggbb; "" with a named preset.`);

/** What `preset` may be: a named look, "custom" for a palette, or "keep"
 *  for the page's colours (a prompt style alone). */
export const PRESET_CHOICES = [...PRESET_NAMES, "custom", "keep"] as const;
/** What `prompt` may be: a style, or "keep" for the page's. */
export const PROMPT_CHOICES = [...PROMPT_STYLES, "keep"] as const;

// Strict tool use caps the union-typed (nullable) parameters across every
// tool at 16 (capability.test.ts counts them), so nothing here is
// nullable: "custom", "" and "keep" stand for "not this".
export const ThemeInput = z
	.object({
		preset: z
			.enum(PRESET_CHOICES)
			.describe("A named look: paper (the default: warm paper, dark ink; also what reset means), night (dark blue, warm accent), sky (pale blue) or matcha (pale green). custom to make a palette from name, paper, ink and accent instead. keep to leave the colours as they are and change only the prompt."),
		name: z
			.string()
			.regex(/^[A-Za-z0-9 -]{0,24}$/)
			.default("")
			.describe('custom only: a short evocative name, 1 to 24 letters, digits, spaces or hyphens ("matcha latte"); "" with a named preset.'),
		paper: hex("the background"),
		ink: hex("the text, readable on the paper"),
		accent: hex("one highlight colour"),
		prompt: z
			.enum(PROMPT_CHOICES)
			.default("keep")
			.describe("The prompt line, as Powerlevel10k draws it: rainbow (coloured segments, one line) for a loud or playful look, lean (the default: plain text, two lines) for a calm one; keep leaves the page's as it is."),
	})
	.strict()
	.refine((i) => i.preset !== "keep" || i.prompt !== "keep", { message: "keep the colours and the prompt changes nothing: give a preset or a prompt style" })
	.refine((i) => i.preset !== "custom" || (NAME.test(cleanName(i.name)) && !!i.paper && !!i.ink && !!i.accent), {
		message: 'custom needs a name (letters, digits, spaces or hyphens, starting and ending with a letter or digit) and all three colours as #rrggbb',
	});
export type ThemeInput = z.infer<typeof ThemeInput>;

/** A name as the model wrote it, as a theme keeps it. */
const cleanName = (n: string) => n.trim().toLowerCase().replace(/\s+/g, " ");

/** A palette and its name, with or without a prompt style: what a call
 *  (or a hand-edit) asks for. Without one, the session's style stays. */
export type ThemeAsk = Palette & { name: string; prompt?: Theme["prompt"] };

/** What a call that changes the colours asks for (not `keep`): a named
 *  preset's theme (its prompt only if the call gives one), or its palette,
 *  lowercased. The fields that don't apply are ignored. */
export function asked(i: ThemeInput): ThemeAsk {
	const prompt = i.prompt !== "keep" ? { prompt: i.prompt } : {};
	if (i.preset !== "custom") {
		const { prompt: _, ...p } = PRESETS[i.preset as PresetName];
		return { ...p, ...prompt };
	}
	return { name: cleanName(i.name), paper: i.paper.toLowerCase(), ink: i.ink.toLowerCase(), accent: i.accent.toLowerCase(), ...prompt };
}

/** A session as a theme reaches it: a tool's port, or the Durable
 *  Object's stub for the card's edits. */
export type ThemeSession = { apply(patch: ViewPatch): Promise<SessionView> };

/** The one road a theme takes into a session: its contrast fixed, then
 *  merged over the session's view (a style it doesn't give stays), which
 *  every open page hears. */
export function commitTheme(session: ThemeSession, t: ThemeAsk): Promise<SessionView> {
	return session.apply({ theme: fixContrast(t).theme });
}

/** The words that name a preset in a question: each preset's own name,
 *  "dark" for night, and the ones that mean paper. */
const WORDS: Record<string, PresetName> = {
	...(Object.fromEntries(PRESET_NAMES.map((p) => [p, p])) as Record<PresetName, PresetName>),
	dark: "night",
	light: "paper",
	default: "paper",
	reset: "paper",
	clear: "paper",
};
const WORD = `(${Object.keys(WORDS).join("|")})`;
const NAMED = [
	new RegExp(`^(?:please )?(?:(?:set|change|switch|make) )?(?:the )?(?:theme|colou?rs?|look)(?: to)? ${WORD}$`),
	new RegExp(`^${WORD} (?:theme|mode)$`),
	new RegExp(`^(?:switch|change) to ${WORD}$`),
];

/** The questions that run it free: "theme night", "set the theme to sky",
 *  "matcha theme", "night mode", "switch to night", "reset the theme",
 *  "clear theme". */
export function parseTheme(q: string): { preset: PresetName } | null {
	const n = q.trim().toLowerCase().replace(/[?.!\s]+$/, "").replace(/\s+/g, " ");
	if (/^(?:reset|clear) (?:the )?(?:theme|colou?rs?|look)$/.test(n)) return { preset: "paper" };
	for (const re of NAMED) {
		const m = re.exec(n);
		if (m) return { preset: WORDS[m[1]!]! };
	}
	return null;
}

const STYLE = `(${PROMPT_STYLES.join("|")})`;
const PROMPT_NAMED = [
	new RegExp(`^(?:p10k|prompt) ${STYLE}$`),
	new RegExp(`^${STYLE} prompt$`),
	new RegExp(`^(?:please )?(?:set|change|switch|make) (?:the )?prompt(?: to)? ${STYLE}$`),
];

/** The prompt questions that run it free: "p10k rainbow", "prompt lean". */
export function parsePrompt(q: string): { preset: "keep"; prompt: PromptStyle } | null {
	const n = q.trim().toLowerCase().replace(/[?.!\s]+$/, "").replace(/\s+/g, " ");
	for (const re of PROMPT_NAMED) {
		const m = re.exec(n);
		if (m) return { preset: "keep", prompt: m[1] as PromptStyle };
	}
	return null;
}

/** The card data for a prompt style alone: the session's theme with it,
 *  or, without a session or in one with no theme yet, the default's, the
 *  card saying only the prompt applies (`only`): the page keeps its own
 *  colours (look.ts). */
async function promptCardFor(s: ThemeSession | undefined, prompt: PromptStyle): Promise<ThemeData> {
	const own = { ...themeData({ ...DEFAULT_THEME, prompt }), only: "prompt" as const };
	if (!s) return own;
	const v = await s.apply({ theme: { prompt } });
	// A session with no theme of its own keeps the prompt beside it, not
	// as paper (session/core.ts changed): every page on the link keeps its
	// own colours and takes the prompt alone.
	return v.view.theme ? themeData(v.view.theme, true, v.expiresAt) : { ...themeData({ ...DEFAULT_THEME, prompt }, true, v.expiresAt), only: "prompt" };
}

/** The theme's card data: kept on the session when there is one, else
 *  for this page only. Then a style not given is the default's, and the
 *  card says only the palette applies (`only`): the page keeps its own
 *  prompt (look.ts). */
export async function themeCardFor(s: ThemeSession | undefined, t: ThemeAsk): Promise<ThemeData> {
	if (!s) return { ...themeData(fixContrast({ ...DEFAULT_THEME, ...t }).theme), ...(t.prompt ? {} : { only: "palette" as const }) };
	const v = await commitTheme(s, t);
	return themeData(v.view.theme ?? DEFAULT_THEME, true, v.expiresAt);
}

export const themeText = (r: ThemeData) => {
	const lasts = r.shared ? `. It stays on this link for ${HOURS} hours` : "";
	return r.theme.name === DEFAULT_THEME.name ? `Back to paper${lasts}.` : `Switched to ${r.theme.name}${lasts}.`;
};
const promptText = (r: ThemeData) => `Prompt: ${r.theme.prompt}${r.shared ? `. It stays on this link for ${HOURS} hours` : ""}.`;

export const setTheme = defineCapability({
	name: "set_theme",
	topic: "the page's colours",
	hint: "the page's colours",
	tree: { name: "theme", emoji: "🎨", brief: "page colors and prompt: presets, or describe a look", ask: "switch to night", plus: "the paint" },
	effect: "view",
	description: `Changes this chat page's look. Use a preset when the request names one: paper (the default, and what reset means), night, sky or matcha. Otherwise set preset to custom and make a palette that evokes what was asked for: paper is the background, ink the text, accent one highlight colour, and a short evocative name; the prompt rainbow for a loud or playful look, lean for a calm one. To change only the prompt line (its two Powerlevel10k looks: lean, plain text on two lines, or rainbow, coloured segments on one), set preset to keep. Contrast that's too low is fixed for you. The change goes to the conversation's session, so anyone with its link sees it, and it lasts ${HOURS} hours after the last change. Draws a card of the theme's colours, which can be edited in place.`,
	input: ThemeInput,
	trust: "own",
	sources: [],
	run: async (i, ctx): Promise<ThemeData> => (i.preset === "keep" ? promptCardFor(ctx.session?.(), i.prompt as PromptStyle) : themeCardFor(ctx.session?.(), asked(i))),
	toModel: (r) => (r ? { theme: r.theme, contrast: r.contrast, shared: r.shared, ...(r.shared ? { lasts: `${HOURS} hours` } : {}) } : null),
	facts: (r) => (r ? [r.theme.name, r.theme.prompt, HOURS] : []),
	toText: (r, i) => (r ? (i.preset === "keep" ? promptText(r) : themeText(r)) : "I couldn't change the look just now."),
	toWidget: (r) => (r ? theme.make(r) : null),
	suggestions: [],
	examples: ["set the theme to night", "make it look like a matcha latte", "p10k rainbow"],
	templates: [
		{ id: "theme.set", parse: parseTheme },
		{ id: "prompt.set", parse: parsePrompt },
	],
	// configure_prompt's calls, kept in transcripts before it folded in here.
	was: { name: "configure_prompt", as: ({ style }) => ({ preset: "keep" as const, prompt: style as PromptStyle }) },
});
