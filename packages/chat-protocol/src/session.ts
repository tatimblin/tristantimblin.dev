// A session: what one conversation shares with whoever holds its link
// (`/chat/?s=<id>`): the page, a visitor's other tabs, and an agent talking
// to the /ask Worker over A2A. The Worker keeps each one in a Durable
// Object (worker/src/session/), every tool runs inside it, and the tools
// that change something change it there: `set_theme` is the first, and the
// view (the page's look) is what it changes. A session forgets itself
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

/** What a session shows: everything a tool may change about the page. One
 *  field for now; a new one gets a default, so an old view still parses. */
export const View = z.object({ theme: Preset.default(DEFAULT_PRESET) });
export type View = z.infer<typeof View>;
export const DEFAULT_VIEW: View = { theme: DEFAULT_PRESET };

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
