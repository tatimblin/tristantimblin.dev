// The page's first steps: before the visitor can type, they talk in emoji.
//
//   step 0  the first question: a key tapped on the page's emoji row (no
//           input yet). He answers in emoji alone (a capability's `mood`).
//   step 1  the input is open, for emoji only (words get "😀❓", never
//           sent). He answers with the key and one word.
//   step 2  the same; he answers with the card's headline and the key.
//   step 3  typing is open, and he talks: the ordinary answer.
//
// The page counts the emoji questions it has sent and sends the count as
// POST /ask's `step`; the Worker voices a fixed answer by it and never
// runs the model below WORDS. Nothing ever says typing is open: the words
// creeping in are the hint.

import { z } from "zod";

/** The step from which he answers in words, and the visitor may type. */
export const WORDS = 3;

export const Step = z.number().int().min(0).max(WORDS);
export type Step = z.infer<typeof Step>;

/** The step a request names, or WORDS for none (an agent, an old page). */
export const stepOf = (raw: unknown): Step => {
	const r = Step.safeParse(raw);
	return r.success ? r.data : WORDS;
};

/** What he says to a question he has no emoji for, by step. */
export const SHRUGS = ["🤷", "🤷 hm", "not sure 🤷"] as const;

/** What he says to words before typing is open (the page says it itself,
 *  and sends nothing). */
export const NOT_YET = "😀❓";

/** The hint at the emoji keyboard, once the input opens. */
export const KEYBOARD_HINT = "😀⌨️";

/** Emoji only: pictographs and what joins or modifies them (ZWJ, VS16,
 *  skin tones, keycaps), and spaces. Not \p{Emoji}: that takes digits. */
export const EMOJI_ONLY = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}‍︎️⃣\s]+$/u;

/** An emoji question as matched: no variation selectors, no spaces
 *  ("🏋️ 🔙" and "🏋🔙" are the same). */
export const emojiForm = (q: string) => q.replace(/[︎️\s]/g, "");

/** A key on the page's emoji row: the emoji, and the question it stands
 *  for (its accessible name). */
export const EmojiKey = z.object({ emoji: z.string().min(1), label: z.string().min(1) });
export type EmojiKey = z.infer<typeof EmojiKey>;
