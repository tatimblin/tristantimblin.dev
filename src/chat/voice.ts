// The page's first steps (@whois/chat-protocol/voice): the visitor talks in
// emoji before they can type. The count of emoji questions sent is kept in
// localStorage, so a visitor who has unlocked typing keeps it on their next
// visit, and it names the stage:
//
//   tap    nothing sent yet: the prompt line holds the emoji keys where
//          its input will be. A letter key nudges toward them.
//   emoji  the input takes the keys' place, for emoji: words get "😀❓"
//          here, never sent and not counted. Its placeholder points at the
//          emoji keyboard.
//   type   WORDS emoji questions on: everything is open.
//
// The stage is data-chat-stage on <html>, set before first paint by an
// inline script (ChatPreset.astro) from the same key, so the keys and the
// input don't flash; chat.css shows each stage's controls.

import { EMOJI_ONLY, KEYBOARD_HINT, WORDS, type Step } from "@whois/chat-protocol/voice";

/** Where the count is kept. */
export const VOICE_KEY = "chat-voice";

export type Stage = "tap" | "emoji" | "type";

/** The stage after `sent` emoji questions. */
export const stageOf = (sent: number): Stage => (sent < 1 ? "tap" : sent < WORDS ? "emoji" : "type");

/** The emoji keyboard's shortcut on this platform, if it has one. */
export function pickerShortcut(platform: string): string {
	if (/mac/i.test(platform)) return "⌃⌘␣";
	if (/win/i.test(platform)) return "⊞ .";
	return "";
}

/** The input's placeholder at `stage`. */
export const placeholderAt = (stage: Stage, platform: string) =>
	stage === "emoji" ? [KEYBOARD_HINT, pickerShortcut(platform)].filter(Boolean).join("  ") : "";

/** What a letter key says while there is no input. */
export const NUDGE = "🙅⌨️ 👆";

/** The count of emoji questions sent, read once (storage off: zero, and
 *  nothing kept). */
function read(): number {
	try {
		const n = Number(localStorage.getItem(VOICE_KEY));
		return Number.isInteger(n) && n > 0 ? Math.min(n, WORDS) : 0;
	} catch {
		return 0;
	}
}

export interface Voice {
	stage(): Stage;
	/** The step to send with the next question. */
	step(): Step;
	/** Whether `q` may be sent now: at the emoji stage, only emoji. */
	allows(q: string): boolean;
	/** `q` was sent: an emoji question before typing is open counts. */
	sent(q: string): void;
}

export function voice(): Voice {
	let count = read();
	return {
		stage: () => stageOf(count),
		step: () => Math.min(count, WORDS) as Step,
		allows: (q) => stageOf(count) === "type" || EMOJI_ONLY.test(q),
		sent(q) {
			if (count >= WORDS || !EMOJI_ONLY.test(q)) return;
			count++;
			try {
				localStorage.setItem(VOICE_KEY, String(count));
			} catch {
				// storage off: this page still counts
			}
		},
	};
}
