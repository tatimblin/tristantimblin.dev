// The emoji questions a /chat tab opened before the emoji first steps were
// removed may still send ("🚲", "🚲🔙", "🎨🌙"), each to the free question it
// stood for. The Worker deploys on the same push as the page, so an old tab
// keeps getting answers for this release; this file (and its one use in
// capability.ts suggestion()) can go in a later push.

/** Emoji only: pictographs and what joins or modifies them, and spaces. */
const EMOJI_ONLY = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}‍︎️⃣\s]+$/u;

/** An emoji question as matched: no variation selectors, no spaces. */
const emojiForm = (q: string) => q.replace(/[︎️\s]/g, "");

const ALIASES = new Map(
	Object.entries({
		"🚲": "how far have you biked?",
		"🚲🔙": "how much did you ride last month?",
		"🎧": "what are you listening to?",
		"👋": "what do you do?",
		"👋📍": "where are you based?",
		"👋🔗": "where can I find you online?",
		"🏋️": "how many days did you train this week?",
		"🎬": "what movie are you seeing next?",
		"✍️": "what have you written lately?",
		"🎨": "theme night",
		"🎨📄": "theme paper",
		"🎨🌙": "theme night",
		"🎨☁️": "theme sky",
		"🎨🍵": "theme matcha",
		"🌙": "theme night",
		"☁️": "theme sky",
		"🍵": "theme matcha",
	}).map(([k, q]) => [emojiForm(k), q]),
);

/** The free question an old tab's emoji question stood for, or null. */
export const legacyEmojiQuestion = (q: string): string | null => (EMOJI_ONLY.test(q) ? (ALIASES.get(emojiForm(q)) ?? null) : null);
