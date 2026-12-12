// One sanitizer for every string a surface prints.
//
// Strings reach a terminal from people who aren't Tristan: Spotify's track,
// artist and album names today, GitHub repo names, film titles and post text
// later, and the model's own words. The website draws them as DOM text now,
// and an SSH server will write them to a real terminal later, where an
// escape sequence is an instruction, not text: clear the screen (ESC[2J),
// retitle the window, plant a link whose words lie about where it goes
// (OSC 8), write to the visitor's clipboard (OSC 52), or overwrite a line
// with CR. Bidi overrides and invisible characters spoof without any
// terminal at all: "gnp.exe" that reads "exe.png", "5​4" that looks
// like 54 but isn't the number the reply check saw, or Unicode tag
// characters that hide words a model reads and a person doesn't.
//
// So every printed string is cleaned once, where it crosses a boundary:
// - the core, before an event is sent (`cleanEvent`, in `checkEvent`), so
//   every surface (web, SSH, MCP) gets clean events;
// - a third-party capability's result, before the model, the template
//   sentence, the facts and the widget are derived from it (capability.ts);
// - the page client, again, for whatever arrives over the network
//   (`parseEvent`, and `draw` in src/chat/transcript.ts).
// Renderers then add their OWN escapes (dim, bold, links) to clean text.
//
// WHAT `cleanText` DOES, in order
// 1. Escape sequences go whole, not just their ESC, so no `[31m` debris:
//    CSI (ESC [ or 8-bit 0x9B, its parameters and final byte); OSC, DCS,
//    SOS, PM and APC (ESC ] P X ^ _) up to their terminator (BEL, ESC \ or
//    0x9C), or to the end of the string when there is none, as a terminal
//    would swallow it; and any other ESC with its intermediates and final
//    byte (ESC c, ESC ( B, a bare ESC). The 8-bit introducers of OSC/DCS/…
//    (0x90, 0x98, 0x9D-0x9F) take their body only when it is terminated:
//    a stray one in mis-decoded text drops alone instead of eating the rest.
// 2. Line breaks become \n: CRLF, a lone CR (so it can't return to the
//    start of a line and overwrite it), VT, FF, NEL (U+0085) and the
//    Unicode line and paragraph separators. A tab becomes a space.
// 3. What's left of C0 (but \n), DEL and C1 (U+0080-U+009F) is removed.
// 4. Bidi controls are removed: embeddings and overrides (U+202A-U+202E),
//    isolates (U+2066-U+2069), the marks (U+200E, U+200F, U+061C).
// 5. Invisible format characters that can spoof are removed: zero width
//    space (U+200B), word joiner and invisible operators (U+2060-U+2064),
//    the deprecated format characters (U+206A-U+206F), BOM / zero width
//    no-break space (U+FEFF), soft hyphen (U+00AD), Mongolian vowel
//    separator (U+180E), Hangul fillers (U+115F, U+1160, U+3164, U+FFA0),
//    interlinear annotation (U+FFF9-U+FFFB), and Unicode tag characters
//    (U+E0000-U+E007F), except inside a real subdivision flag (🏴 then
//    2-7 tag letters then CANCEL TAG).
// 6. ZWJ and ZWNJ (U+200D, U+200C) stay where scripts need them, between
//    two non-ASCII characters (👩‍💻, Persian), and go anywhere else
//    ("5‍4", a joiner at an edge or beside a space).
// 7. Lone surrogates become U+FFFD.
// 8. NFC, so a decomposed é is the same string as a composed one.
// 9. Options: `collapse` turns each run of spaces and tabs into one space,
//    three or more line breaks into two, and trims; `max` caps the length
//    in UTF-16 units, cutting between graphemes and ending in "…".
//
// Emoji (with their ZWJ sequences, skin tones, variation selectors and
// keycaps), CJK, accents and combining marks pass untouched. The functions
// are pure, have no dependencies, and are idempotent: cleaning a clean
// string changes nothing, so cleaning at two boundaries is harmless.

import type { AskEvent } from "./events";

export interface CleanOptions {
	/** Runs of spaces and tabs → one space, 3+ line breaks → 2, then trim. */
	collapse?: boolean;
	/** The longest the result may be, in UTF-16 units, "…" included. */
	max?: number;
}

/** Anything a clean string can't hold, or that needs a closer look: the fast
 *  path returns a string without any of these after NFC alone. Surrogates are
 *  here so tag characters and lone halves are looked at (emoji then take the
 *  slow path too, which keeps them). */
// (These two are built from strings: a bundler may write the escaped line
// and paragraph separators out as raw characters, which end a regex literal.)
const SUSPECT = new RegExp("[\\0-\\x1f\\x7f-\\x9f\\u00ad\\u061c\\u115f\\u1160\\u180e\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\u3164\\ufeff\\uffa0\\ufff9-\\ufffb\\ud800-\\udfff]");

/** Step 1: whole escape sequences. In order: CSI; ESC-introduced string
 *  sequences (to their terminator or the end); 8-bit string sequences (only
 *  when terminated); any other ESC sequence, or a bare ESC. */
const SEQUENCE =
	/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]?|\x1b[\]PX^_][^]*?(?:\x07|\x1b\\|\x9c|$)|[\x90\x98\x9d-\x9f][^\x90\x98\x9b\x9d-\x9f\x1b]*?(?:\x07|\x1b\\|\x9c)|\x1b[ -/]*[0-~]?/g;
/** Step 2: every line break, as one. */
const BREAK = new RegExp("\\r\\n|[\\r\\v\\f\\x85\\u2028\\u2029]", "g");
/** Step 3: C0 but \n, DEL, C1. (Tabs are spaces by now.) */
const CONTROL = /[\0-\x09\x0b-\x1f\x7f-\x9f]/g;
/** Steps 4 and 5: bidi controls and invisible format characters. */
const INVISIBLE = /[­؜ᅟᅠ᠎​‎‏‪-‮⁠-⁤⁦-⁯ㅤ﻿ﾠ￹-￻]/g;
/** Step 5: tag characters, keeping a whole subdivision flag. */
const TAGS = /\u{1F3F4}[\u{E0020}-\u{E007E}]{2,7}\u{E007F}|[\u{E0000}-\u{E007F}]/gu;
/** Step 6: a joiner not between two non-ASCII, non-space characters. */
const STRAY_JOINER = /(?<![^\0-\x7f\s])[‌‍]|[‌‍](?![^\0-\x7f\s])/gu;
/** Step 7. */
const LONE_SURROGATE = /\p{Cs}/gu;

const graphemes = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("en", { granularity: "grapheme" }) : null;

/** `s` cut to at most `max` UTF-16 units, between graphemes, ending in "…". */
function cap(s: string, max: number): string {
	if (s.length <= max) return s;
	if (max <= 1) return max === 1 ? "…" : "";
	let out = "";
	if (graphemes) {
		for (const { segment } of graphemes.segment(s)) {
			if (out.length + segment.length > max - 1) break;
			out += segment;
		}
	} else {
		for (const ch of s) {
			if (out.length + ch.length > max - 1) break;
			out += ch;
		}
	}
	return out.trimEnd() + "…";
}

/** Display text, safe to print on any surface: escape sequences, control
 *  characters, bidi controls and spoofing invisibles removed, line breaks as
 *  \n, NFC. See the file's header for exactly what and why. */
export function cleanText(s: string, opts: CleanOptions = {}): string {
	if (typeof s !== "string") return "";
	let out = s;
	if (SUSPECT.test(out)) {
		out = out
			.replace(SEQUENCE, "")
			.replace(BREAK, "\n")
			.replace(/\t/g, " ")
			.replace(CONTROL, "")
			.replace(INVISIBLE, "")
			.replace(TAGS, (m) => (m.codePointAt(0) === 0x1f3f4 ? m : ""))
			.replace(STRAY_JOINER, "")
			.replace(LONE_SURROGATE, "�");
	}
	out = out.normalize("NFC");
	if (opts.collapse)
		out = out
			.replace(/[^\S\n]+/g, " ")
			.replace(/ ?\n ?/g, "\n")
			.replace(/\n{3,}/g, "\n\n")
			.trim();
	if (opts.max !== undefined) out = cap(out, Math.max(0, Math.floor(opts.max)));
	return out;
}

/** A one-line field (a title, a label, a tool arg): `cleanText`, with every
 *  line break a space, so data can't start a line of its own. */
export function cleanLine(s: string, opts: CleanOptions = {}): string {
	// Collapse and cap after the newlines go, so both see the one line.
	const text = cleanText(s).replace(/\n/g, " ");
	return opts.collapse || opts.max !== undefined ? cleanText(text, opts) : text;
}

/** How deep `cleanDeep` walks: events and results are shallow, and a hostile
 *  payload can't recurse without end. Deeper values are dropped. */
const MAX_DEPTH = 32;

const isPlain = (v: unknown): v is object => {
	if (!v || typeof v !== "object") return false;
	const proto = Object.getPrototypeOf(v);
	return proto === Object.prototype || proto === null;
};

/** Every string in a JSON-like value (keys too) through `clean`: plain
 *  objects and arrays are copied, other values kept as they are. Builds
 *  objects with `Object.fromEntries`, so a `__proto__` key stays a key. */
export function cleanDeep<T>(value: T, clean: (s: string) => string = cleanLine, depth = 0): T {
	if (typeof value === "string") return clean(value) as T;
	if (depth > MAX_DEPTH) return undefined as T;
	if (Array.isArray(value)) return value.map((v) => cleanDeep(v, clean, depth + 1)) as T;
	if (isPlain(value))
		return Object.fromEntries(Object.entries(value as object).map(([k, v]) => [clean(k), cleanDeep(v, clean, depth + 1)])) as T;
	return value;
}

/** An event with every string clean: the fields that are paragraphs (a text
 *  event's `delta`, a widget's plain `text`, a limit's or an error's `text`)
 *  through `cleanText`, every other string (ids, names, tool args, labels,
 *  heading runs, prompts, links, widget data) through `cleanLine`. Takes
 *  anything (a client hands it parsed JSON before the schema check) and
 *  returns a copy; the input is never changed. */
export function cleanEvent<E extends AskEvent>(e: E): E;
export function cleanEvent(e: unknown): unknown;
export function cleanEvent(e: unknown): unknown {
	const out = cleanDeep(e);
	if (!out || typeof out !== "object" || Array.isArray(out)) return out;
	const raw = e as Record<string, unknown>;
	const o = out as Record<string, unknown>;
	const paragraph = (key: string) => {
		if (typeof raw[key] === "string") o[key] = cleanText(raw[key] as string);
	};
	if (o.type === "text") paragraph("delta");
	if (o.type === "widget" || o.type === "limit" || o.type === "error") paragraph("text");
	return o;
}
