// A session: what one conversation shares with whoever holds its link
// (`/chat/?s=<id>`): the page, a visitor's other tabs, and an agent talking
// to the /ask Worker over A2A. The Worker keeps each one in a Durable
// Object (worker/src/session/), every tool runs inside it, and the tools
// that change something change it there: `set_theme` and `configure_prompt`, and
// the view (the page's look) is what they change. A session forgets itself
// SESSION_TTL_MS after its last change.
//
// This module is the contract: the presets, the view, the id, and the
// messages an open page hears on the session's live socket. DOM-free and
// Worker-safe.

import { z } from "zod";

/** The page's colour presets. `paper` is the default; "clear" and "reset"
 *  go back to it. Each is a set of tokens in the design system
 *  (theme/design-system/src/tokens/presets.css), keyed by data-preset on <html>. */
export const PRESETS = ["paper", "night", "sky", "matcha"] as const;
export const Preset = z.enum(PRESETS);
export type Preset = z.infer<typeof Preset>;
export const DEFAULT_PRESET: Preset = "paper";

/** set_theme's key on the page's emoji row (voice.ts). The page sends it
 *  with the next preset's emoji: "🎨🌙". */
export const THEME_KEY = "🎨";

/** Each preset as an emoji, after THEME_KEY or alone. */
export const PRESET_EMOJI: Record<Preset, string> = { paper: "📄", night: "🌙", sky: "☁️", matcha: "🍵" };

/** The preset after `p`, round the list. */
export const nextPreset = (p: Preset): Preset => PRESETS[(PRESETS.indexOf(p) + 1) % PRESETS.length]!;

/** The prompt line, as Powerlevel10k's wizard sets it (./p10k.ts names
 *  the variables): its style (lean, plain text; rainbow, coloured
 *  segments), its height (two lines: the status over ❯; one: both on a
 *  line), whether an answered question keeps only ❯ (the transient prompt),
 *  and ❯'s colour, an xterm-256 index (null: the preset's accent). */
export const PROMPT_STYLES = ["lean", "rainbow"] as const;
export const PromptConfig = z.object({
	style: z.enum(PROMPT_STYLES).default("lean"),
	lines: z.union([z.literal(1), z.literal(2)]).default(2),
	transient: z.boolean().default(true),
	accent: z.number().int().min(0).max(255).nullable().default(null),
});
export type PromptConfig = z.infer<typeof PromptConfig>;
export const DEFAULT_PROMPT: PromptConfig = { style: "lean", lines: 2, transient: true, accent: null };

/** What a session shows: everything a tool may change about the page. A
 *  new field gets a default, so an old view still parses. */
export const View = z.object({ theme: Preset.default(DEFAULT_PRESET), prompt: PromptConfig.default(DEFAULT_PROMPT) });
export type View = z.infer<typeof View>;
export const DEFAULT_VIEW: View = { theme: DEFAULT_PRESET, prompt: DEFAULT_PROMPT };

/** A change to the view: any field, and any part of the prompt. */
export type ViewPatch = { theme?: Preset; prompt?: Partial<PromptConfig> };

/** A session forgets itself this long after its last change. */
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const SESSION_TTL_HOURS = SESSION_TTL_MS / 3_600_000;

/** What a change kept by a session says of how long it lasts. */
export const SHARED_FOR = `on this link for ${SESSION_TTL_HOURS} hours`;

/** A session's id: 22 base64url characters (128 random bits), the whole of
 *  what lets someone into it. Never logged. */
export const SessionId = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
export type SessionId = z.infer<typeof SessionId>;

/** `raw` if it is a session id, else null. */
export const parseSessionId = (raw: unknown): SessionId | null => (SessionId.safeParse(raw).success ? (raw as SessionId) : null);

/** The query parameter a session link carries. */
export const SESSION_PARAM = "s";

/** What the live socket sends when it opens and after every change: the view, and when the session expires
 *  (ms since the epoch). */
export const SessionView = z.object({ type: z.literal("view"), view: View, expiresAt: z.number().int().positive() });
export type SessionView = z.infer<typeof SessionView>;

/** A message from the live socket, or null for one this page doesn't know. */
export function parseSessionMessage(raw: unknown): SessionView | null {
	const r = SessionView.safeParse(raw);
	return r.success ? r.data : null;
}
