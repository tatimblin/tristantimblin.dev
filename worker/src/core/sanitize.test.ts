import { describe, expect, test } from "bun:test";
import type { NowPlaying } from "../tools/music";
import { parseNowPlaying } from "../tools/music";
import { stat } from "../widgets";
import type { AnsiContext } from "../widgets";
import { ask, type Model } from "./ask";
import { claudeModel } from "../ai/converse";
import { fakeStream, text, use } from "../ai/fake-stream";
import type Anthropic from "@anthropic-ai/sdk";
import { encodeEvent, parseEvent, type AskEvent } from "./events";
import { cleanDeep, cleanEvent, cleanLine, cleanText } from "./sanitize";
import { memoryLoader } from "./source";

const ESC = "\x1b";
/** Anything no clean string may hold: C0 but \n, DEL, C1, bidi controls,
 *  spoofing invisibles, tag characters. */
const UNSAFE = /[\0-\x09\x0b-\x1f\x7f-\x9f­؜​‎‏‪-‮⁠-⁤⁦-⁯﻿\u{E0000}-\u{E007F}]/u;

/** Every string in a value, keys included. */
function strings(v: unknown, out: string[] = []): string[] {
	if (typeof v === "string") out.push(v);
	else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
	else if (v && typeof v === "object")
		for (const [k, x] of Object.entries(v)) {
			out.push(k);
			strings(x, out);
		}
	return out;
}

describe("cleanText: hostile input", () => {
	const cases: [string, string, string][] = [
		["clear screen (CSI)", `a${ESC}[2Jb`, "ab"],
		["SGR colour, no debris", `${ESC}[31mred${ESC}[0m`, "red"],
		["cursor moves", `x${ESC}[10;20Hy${ESC}[1A`, "xy"],
		["CSI with private params", `${ESC}[?1049hz`, "z"],
		["OSC 8 link, ESC \\ terminated", `${ESC}]8;;https://evil.example${ESC}\\click${ESC}]8;;${ESC}\\`, "click"],
		["OSC 8 link, BEL terminated", `${ESC}]8;;https://evil.example\x07click${ESC}]8;;\x07`, "click"],
		["OSC 52 clipboard write", `song${ESC}]52;c;cm0gLXJmIH4=\x07`, "song"],
		["OSC window title", `${ESC}]0;pwned\x07title`, "title"],
		["unterminated OSC swallows the rest", `ok${ESC}]0;still title`, "ok"],
		["CSI via 8-bit 0x9B", "a\x9b2Jb", "ab"],
		["OSC via 8-bit 0x9D with ST", "a\x9d0;t\x9cb", "ab"],
		["stray 8-bit OSC introducer alone", "caf\x9de au lait", "cafe au lait"],
		["DCS", `x${ESC}P1$qm${ESC}\\y`, "xy"],
		["APC and PM", `${ESC}_hidden${ESC}\\a${ESC}^pm${ESC}\\b`, "ab"],
		["bare ESC", `a${ESC}`, "a"],
		["ESC c reset", `${ESC}cfresh`, "fresh"],
		["ESC ( B charset", `${ESC}(Bplain`, "plain"],
		["C1 bytes", "a\x85b\x84c\x9fd", "a\nbcd"],
		["NUL and BEL", "a\0b\x07c", "abc"],
		["DEL", "a\x7fb", "ab"],
		["backspace", "abc\b\b\bxyz", "abcxyz"],
		["CR overwrite becomes a new line", "safe text\rEVIL", "safe text\nEVIL"],
		["CRLF", "one\r\ntwo", "one\ntwo"],
		["tab becomes a space", "a\tb", "a b"],
		["VT, FF and the Unicode separators break lines", "a\vb\fc d e", "a\nb\nc\nd\ne"],
		["bidi override around text", "‮gnp.exe‬", "gnp.exe"],
		["RLO in a track name", "Song ‮eman kcart‬ (Live)", "Song eman kcart (Live)"],
		["bidi isolates", "⁦a⁧b⁨c⁩", "abc"],
		["bidi marks", "a‎b‏c؜d", "abcd"],
		["zero width space inside a number", "5​4 miles", "54 miles"],
		["zero width joiner inside a number", "5‍4", "54"],
		["zero width non-joiner beside ASCII", "1‌000", "1000"],
		["word joiner and BOM", "﻿a⁠b", "ab"],
		["soft hyphen inside a number", "1­2", "12"],
		["tag characters smuggling words", "hi\u{E0069}\u{E0067}\u{E006E}\u{E006F}\u{E0072}\u{E0065}", "hi"],
		["lone surrogate", "a\ud800b", "a�b"],
		["Hangul filler as a blank name", "ㅤ", ""],
	];
	for (const [name, input, want] of cases) test(name, () => expect(cleanText(input)).toBe(want));
});

describe("cleanText: legit input is unchanged", () => {
	const keep = [
		"plain ASCII, with punctuation: 552.3 mi!",
		"👩‍💻 and 👨‍👩‍👧‍👦 and 🏳️‍🌈",
		"👍🏽 skin tone, ❤️ variation selector, 1️⃣ keycap",
		"🏴󠁧󠁢󠁳󠁣󠁴󠁿 a subdivision flag",
		"Beyoncé, Sigur Rós, Motörhead, Ñandú",
		"坂本龍一 · 東京 · 서울 · Москва",
		"می‌خواهم (Persian, with a ZWNJ)",
		"ﷺ عربي",
		"two\nlines",
		"  spaced   out  ",
		"",
	];
	for (const s of keep) test(JSON.stringify(s), () => expect(cleanText(s)).toBe(s));

	test("NFC: a decomposed é is composed", () => {
		expect(cleanText("Beyoncé")).toBe("Beyoncé");
		expect(cleanText("Beyoncé")).toBe("Beyoncé");
	});
	test("combining marks with no composed form survive", () => {
		expect(cleanText("q̣̇")).toBe("q̣̇".normalize("NFC"));
	});
	test("idempotent", () => {
		const hostile = `‮5​4${ESC}[2J\r\x9b1m👩‍💻\u{E0041}é\t`;
		const once = cleanText(hostile);
		expect(cleanText(once)).toBe(once);
		expect(cleanLine(cleanLine(hostile))).toBe(cleanLine(hostile));
	});
	test("not a string comes back empty", () => {
		expect(cleanText(undefined as unknown as string)).toBe("");
	});
});

describe("options", () => {
	test("collapse: runs of spaces and tabs, blank lines, ends", () => {
		expect(cleanText("  a \t  b\n\n\n\nc  \n d ", { collapse: true })).toBe("a b\n\nc\nd");
	});
	test("max: cut between graphemes with an ellipsis", () => {
		expect(cleanText("abcdefgh", { max: 5 })).toBe("abcd…");
		expect(cleanText("abc", { max: 5 })).toBe("abc");
		// The ZWJ family is one grapheme of 11 units: never split.
		expect(cleanText("ab👨‍👩‍👧‍👦cd", { max: 8 })).toBe("ab…");
	});
});

describe("cleanLine", () => {
	test("newlines and CR become spaces", () => {
		expect(cleanLine("a\nb\r\nc\rd")).toBe("a b c d");
	});
	test("escapes still go whole", () => {
		expect(cleanLine(`Track${ESC}[2J\n${ESC}]8;;https://x.y${ESC}\\Name`)).toBe("Track Name");
	});
	test("collapse and max see the one line", () => {
		expect(cleanLine(" a \n\n b ", { collapse: true })).toBe("a b");
		expect(cleanLine("abc\ndef", { max: 6 })).toBe("abc d…");
	});
});

describe("cleanDeep and cleanEvent", () => {
	test("every string, keys too; a __proto__ key stays a key", () => {
		const raw = JSON.parse(`{"a${"\\u001b"}[1m":["x\\u202ey",1,true,null],"__proto__":{"z":"\\u0000q"}}`);
		const out = cleanDeep(raw) as Record<string, unknown>;
		expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
		expect(out).toEqual(JSON.parse(`{"a":["xy",1,true,null],"__proto__":{"z":"q"}}`));
		expect(raw["a\x1b[1m"]).toEqual(["x‮y", 1, true, null]);
	});
	test("paragraph fields keep their line breaks; one-line fields don't", () => {
		expect(cleanEvent({ type: "text", id: "t1", delta: "a\r\nb\x1b[2J" })).toEqual({ type: "text", id: "t1", delta: "a\nb" });
		expect(cleanEvent({ type: "error", text: "x\ny" })).toEqual({ type: "error", text: "x\ny" });
		const tool = cleanEvent({ type: "tool", id: "c1", name: "rides", args: { q: "a\n\x1b]0;t\x07b" }, state: "running", label: "che‮cking" });
		expect(tool).toEqual({ type: "tool", id: "c1", name: "rides", args: { q: "a b" }, state: "running", label: "checking" });
		const h = cleanEvent({ type: "heading", id: "h1", runs: [{ text: "hi\n", action: { type: "ask", prompt: "‮who" } }] });
		expect(h).toEqual({ type: "heading", id: "h1", runs: [{ text: "hi ", action: { type: "ask", prompt: "who" } }] });
	});
	test("parseEvent cleans what came over the network", () => {
		const raw = JSON.parse(JSON.stringify({ type: "suggest", id: "s1", items: [{ id: "x", label: "\x1b[8mhidden\x1b[0m ask", action: { type: "ask", prompt: "ask\x9b2J" } }] }));
		expect(parseEvent(raw)).toEqual({ type: "suggest", id: "s1", items: [{ id: "x", label: "hidden ask", action: { type: "ask", prompt: "ask" } }] });
		// A label that is nothing but escapes is empty once cleaned: dropped.
		expect(parseEvent({ ...raw, items: [{ ...raw.items[0], label: "\x1b[2J" }] })).toBeNull();
	});
});

describe("end to end: a hostile track name", () => {
	const HOSTILE: NowPlaying = {
		playing: true,
		track: `‮evil${ESC}[2J${ESC}]52;c;cm0gLXJm\x07 5​4\rTrack`,
		artists: `Art${ESC}]8;;https://evil.example${ESC}\\ist\x9b31m⁦`,
		album: "Alb\0um\u{E0069}\u{E0067}\u{E006E}",
		url: "https://open.spotify.com/track/1",
	};
	const events = async (model?: Model, q = "what are you listening to?") => {
		const out: AskEvent[] = [];
		for await (const e of ask(q, memoryLoader(() => "", { live: { spotify: async () => HOSTILE } }), { today: "2026-12-12", model })) out.push(e);
		return out;
	};

	test("the core's events hold no control, bidi or invisible character, before and after the wire", async () => {
		const raw = await events();
		for (const s of strings(raw)) expect(s).not.toMatch(UNSAFE);
		const wire = raw.map(encodeEvent).join("");
		expect(wire).not.toMatch(/\\u00(?:1[0-9a-f]|0[0-8bcef]|7f)/i);
		for (const s of strings(wire.trim().split("\n").map((l) => JSON.parse(l)))) expect(s).not.toMatch(UNSAFE);
		const text = raw.find((e) => e.type === "text");
		expect(text).toMatchObject({ delta: "Right now I'm listening to evil 54 Track by Artist." });
		const w = raw.find((e) => e.type === "widget");
		expect(w).toMatchObject({ data: { value: "evil 54 Track", caption: "Artist · Album" } });
	});

	test("the model reads clean data, and the reply check sees the same numbers", async () => {
		const fake = fakeStream({ content: [use("now_playing", {})] }, { content: [text("I'm on evil 5​4 ‮Track.")] });
		const lines: string[] = [];
		const ev = await events(claudeModel(fake.stream, (l) => lines.push(l)), "what song is on?");
		const result = (fake.sent[1]!.messages[2]!.content as Anthropic.Beta.BetaToolResultBlockParam[])[0]!.content as string;
		expect(result).not.toMatch(UNSAFE);
		expect(JSON.parse(result).data.track).toBe("evil 54 Track");
		// The check passed on the cleaned words: "54" is in the facts.
		expect(lines.map((l) => JSON.parse(l)).find((l) => l.event === "claude_reply")).toMatchObject({ used: "model", sentences: 1 });
		for (const s of strings(ev.map((e) => JSON.parse(encodeEvent(e))))) expect(s).not.toMatch(UNSAFE);
		expect(ev.find((e) => e.type === "text")).toMatchObject({ delta: "I'm on evil 54 Track." });
	});

	test("the widget's ANSI holds only the renderer's own escapes", () => {
		const ctx: AnsiContext = { width: 80, color: "truecolor", unicode: true, osc8: true };
		// Raw, uncleaned data straight into the renderer: its own guard.
		const data = { name: "music", title: "spotify\x1b[2J", value: HOSTILE.track, caption: HOSTILE.artists, href: HOSTILE.url };
		const lines = stat.ansi(stat.schema.parse(data), ctx);
		const OWN = /\x1b\[[0-9;]*m|\x1b\]8;;(?:https:\/\/open\.spotify\.com\/track\/1)?\x1b\\/g;
		for (const line of lines) expect(line.replace(OWN, "")).not.toMatch(UNSAFE);
		expect(lines.join("\n")).toContain("evil 54 Track");
	});

	test("the feed's parser cleans names, and a name of only escapes is no track", () => {
		const np = parseNowPlaying(JSON.stringify({ playing: true, track: "  A‮  B\x1b[1m ", artists: [{ name: "C\x9b2J" }], album: "\x1b[2J" }));
		expect(np).toEqual({ playing: true, track: "A B", artists: "C" });
		expect(parseNowPlaying(JSON.stringify({ track: "\x1b[2J‮" }))).toBeNull();
	});
});
