// The prompt line's settings (session.ts PromptConfig) in Powerlevel10k's
// words: the `typeset -g POWERLEVEL9K_*` lines a ~/.p10k.zsh holds, and the
// flags of `p10k configure`, the wizard's answers as one command. Both are
// questions /ask answers free (worker/src/capabilities/prompt.ts); the page
// reads the lines back with `cat ~/.p10k.zsh` and asks the wizard's
// questions itself (src/chat/p10k.ts). DOM-free and Worker-safe.
//
// Two of the four are p10k's own variables: the transient prompt and ❯'s
// colour (an xterm-256 index, as p10k takes it). p10k writes the other two,
// the style and the height, as a whole other file; here they are a line
// each, named in p10k's way (STYLE and PROMPT_LINES are this page's own).

import { PROMPT_STYLES, type PromptConfig } from "./session";

export const VARS = {
	style: "POWERLEVEL9K_STYLE",
	lines: "POWERLEVEL9K_PROMPT_LINES",
	transient: "POWERLEVEL9K_TRANSIENT_PROMPT",
	accent: "POWERLEVEL9K_PROMPT_CHAR_OK_VIINS_FOREGROUND",
} as const satisfies Record<keyof PromptConfig, string>;

/** What an accent of null is written as. */
const DEFAULT_WORD = "default";

/** One setting as its variable's value. */
function valueOf<K extends keyof PromptConfig>(k: K, c: PromptConfig): string {
	if (k === "transient") return c.transient ? "always" : "off";
	if (k === "accent") return c.accent === null ? DEFAULT_WORD : String(c.accent);
	return String(c[k]);
}

/** The settings as ~/.p10k.zsh's lines, in VARS's order. */
export const p10kLines = (c: PromptConfig): { name: string; value: string }[] =>
	(Object.keys(VARS) as (keyof PromptConfig)[]).map((k) => ({ name: VARS[k], value: valueOf(k, c) }));

/** The file's text: one `typeset -g` per line. */
export const p10kFile = (c: PromptConfig) => p10kLines(c).map((l) => `typeset -g ${l.name}=${l.value}`).join("\n");

/** One variable's value read into its setting, or null for one it can't be. */
function settingOf(name: string, raw: string): Partial<PromptConfig> | null {
	const v = raw.replace(/^(["'])(.*)\1$/, "$2").trim().toLowerCase();
	switch (name) {
		case VARS.style:
			return (PROMPT_STYLES as readonly string[]).includes(v) ? { style: v as PromptConfig["style"] } : null;
		case VARS.lines:
			return v === "1" || v === "2" ? { lines: Number(v) as 1 | 2 } : null;
		case VARS.transient:
			// p10k's values: always, same-dir (as always here: there is one dir), off.
			return v === "always" || v === "same-dir" ? { transient: true } : v === "off" ? { transient: false } : null;
		case VARS.accent:
			return v === DEFAULT_WORD || v === "" ? { accent: null } : accentOf(v);
		default:
			return null;
	}
}

/** An xterm-256 index, as p10k and the wizard take one. */
function accentOf(v: string): Partial<PromptConfig> | null {
	if (!/^\d{1,3}$/.test(v)) return null;
	const n = Number(v);
	return n <= 255 ? { accent: n } : null;
}

const TYPESET = /^(?:typeset\s+-g\s+)?(POWERLEVEL9K_[A-Z0-9_]+)=(\S*)$/i;

/** `typeset -g POWERLEVEL9K_<VAR>=<value>`, one or several (by `;`), or the
 *  bare assignment, in any case: the settings they make, or null when any
 *  isn't one. */
export function parseTypeset(q: string): Partial<PromptConfig> | null {
	const parts = q
		.trim()
		.split(";")
		.map((p) => p.trim())
		.filter(Boolean);
	if (!parts.length) return null;
	let out: Partial<PromptConfig> = {};
	for (const p of parts) {
		const m = TYPESET.exec(p);
		const s = m ? settingOf(m[1]!.toUpperCase(), m[2]!) : null;
		if (!s) return null;
		out = { ...out, ...s };
	}
	return out;
}

/** The wizard's command: `p10k configure`, then a flag per answer. */
export const CONFIGURE = "p10k configure";

/** A bare `p10k configure`: the page asks the wizard's questions. */
export const isConfigure = (q: string) => q.trim().toLowerCase().replace(/\s+/g, " ") === CONFIGURE;

/** The answers as one command: `p10k configure --style rainbow --lines 1
 *  --transient off --accent 76`. */
export function configureCommand(p: Partial<PromptConfig>): string {
	const flags: string[] = [];
	if (p.style) flags.push(`--style ${p.style}`);
	if (p.lines) flags.push(`--lines ${p.lines}`);
	if (p.transient !== undefined) flags.push(`--transient ${p.transient ? "on" : "off"}`);
	if (p.accent !== undefined) flags.push(`--accent ${p.accent ?? DEFAULT_WORD}`);
	return [CONFIGURE, ...flags].join(" ");
}

const FLAG: Record<string, (v: string) => Partial<PromptConfig> | null> = {
	style: (v) => settingOf(VARS.style, v),
	lines: (v) => settingOf(VARS.lines, v),
	transient: (v) => (v === "on" ? { transient: true } : v === "off" ? { transient: false } : null),
	accent: (v) => settingOf(VARS.accent, v),
};

/** `p10k configure` with at least one flag: the settings, or null. */
export function parseConfigure(q: string): Partial<PromptConfig> | null {
	const words = q.trim().toLowerCase().split(/\s+/);
	if (words[0] !== "p10k" || words[1] !== "configure" || words.length < 4 || words.length % 2) return null;
	let out: Partial<PromptConfig> = {};
	for (let i = 2; i < words.length; i += 2) {
		const flag = /^--([a-z]+)$/.exec(words[i]!)?.[1];
		const s = flag && FLAG[flag] ? FLAG[flag](words[i + 1]!) : null;
		if (!s) return null;
		out = { ...out, ...s };
	}
	return out;
}

/** The 16 system colours, as xterm draws them. */
const SYSTEM = [
	"000000", "800000", "008000", "808000", "000080", "800080", "008080", "c0c0c0",
	"808080", "ff0000", "00ff00", "ffff00", "0000ff", "ff00ff", "00ffff", "ffffff",
];
const CUBE = [0, 95, 135, 175, 215, 255];
const hex2 = (n: number) => n.toString(16).padStart(2, "0");

/** An xterm-256 index as #rrggbb: the system 16, the 6×6×6 cube, then 24 greys. */
export function xterm256(n: number): string {
	if (!Number.isInteger(n) || n < 0 || n > 255) throw new RangeError(`xterm256: ${n}`);
	if (n < 16) return `#${SYSTEM[n]}`;
	if (n < 232) {
		const i = n - 16;
		return `#${hex2(CUBE[Math.floor(i / 36)]!)}${hex2(CUBE[Math.floor(i / 6) % 6]!)}${hex2(CUBE[i % 6]!)}`;
	}
	const g = 8 + (n - 232) * 10;
	return `#${hex2(g)}${hex2(g)}${hex2(g)}`;
}
