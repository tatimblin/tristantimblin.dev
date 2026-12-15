import { describe, expect, test } from "bun:test";
import { configureCommand, isConfigure, p10kFile, parseConfigure, parseTypeset, xterm256 } from "./p10k";
import { DEFAULT_PROMPT, DEFAULT_VIEW, View } from "./session";

describe("xterm256", () => {
	test("the system colours, the cube and the greys", () => {
		expect(xterm256(1)).toBe("#800000");
		expect(xterm256(16)).toBe("#000000");
		expect(xterm256(76)).toBe("#5fd700");
		expect(xterm256(208)).toBe("#ff8700");
		expect(xterm256(231)).toBe("#ffffff");
		expect(xterm256(232)).toBe("#080808");
		expect(xterm256(255)).toBe("#eeeeee");
		expect(() => xterm256(256)).toThrow();
	});
});

describe("~/.p10k.zsh", () => {
	test("the defaults, one typeset per setting", () => {
		expect(p10kFile(DEFAULT_PROMPT)).toBe(
			[
				"typeset -g POWERLEVEL9K_STYLE=lean",
				"typeset -g POWERLEVEL9K_PROMPT_LINES=2",
				"typeset -g POWERLEVEL9K_TRANSIENT_PROMPT=always",
				"typeset -g POWERLEVEL9K_PROMPT_CHAR_OK_VIINS_FOREGROUND=default",
			].join("\n"),
		);
	});
	test("every line it writes reads back", () => {
		const c = { style: "rainbow", lines: 1, transient: false, accent: 76 } as const;
		expect(parseTypeset(p10kFile(c).replace(/\n/g, ";"))).toEqual(c);
		expect(parseTypeset(p10kFile(DEFAULT_PROMPT).replace(/\n/g, "; "))).toEqual(DEFAULT_PROMPT);
	});
	test("typeset: p10k's own values, quotes, the bare assignment", () => {
		expect(parseTypeset("typeset -g POWERLEVEL9K_PROMPT_CHAR_OK_VIINS_FOREGROUND=208")).toEqual({ accent: 208 });
		expect(parseTypeset("typeset -g POWERLEVEL9K_TRANSIENT_PROMPT=same-dir")).toEqual({ transient: true });
		expect(parseTypeset('POWERLEVEL9K_STYLE="rainbow"')).toEqual({ style: "rainbow" });
		expect(parseTypeset("typeset -g POWERLEVEL9K_PROMPT_LINES=1")).toEqual({ lines: 1 });
	});
	test("typeset: anything else is not one", () => {
		expect(parseTypeset("typeset -g POWERLEVEL9K_PROMPT_LINES=3")).toBeNull();
		expect(parseTypeset("typeset -g POWERLEVEL9K_PROMPT_CHAR_OK_VIINS_FOREGROUND=300")).toBeNull();
		expect(parseTypeset("typeset -g POWERLEVEL9K_DIR_FOREGROUND=31")).toBeNull();
		expect(parseTypeset("typeset -g POWERLEVEL9K_STYLE=lean; rm -rf ~")).toBeNull();
		expect(parseTypeset("what is your prompt")).toBeNull();
		expect(parseTypeset("")).toBeNull();
	});
});

describe("p10k configure", () => {
	test("a command for the answers, and back", () => {
		const answers = { style: "rainbow", lines: 1, transient: false, accent: null } as const;
		const cmd = configureCommand(answers);
		expect(cmd).toBe("p10k configure --style rainbow --lines 1 --transient off --accent default");
		expect(parseConfigure(cmd)).toEqual(answers);
		expect(parseConfigure("p10k configure --accent 39")).toEqual({ accent: 39 });
	});
	test("bare, it's the page's wizard; a bad flag is nothing", () => {
		expect(isConfigure(" P10K  configure ")).toBe(true);
		expect(parseConfigure("p10k configure")).toBeNull();
		expect(parseConfigure("p10k configure --style neon")).toBeNull();
		expect(parseConfigure("p10k configure --colour 39")).toBeNull();
		expect(parseConfigure("p10k configure --lines")).toBeNull();
	});
});

describe("the view", () => {
	test("an old view, without a prompt, still parses", () => {
		expect(View.parse({ theme: "night" })).toEqual({ ...DEFAULT_VIEW, theme: "night" });
		expect(View.parse({ theme: "sky", prompt: { style: "rainbow" } }).prompt).toEqual({ ...DEFAULT_PROMPT, style: "rainbow" });
	});
});
