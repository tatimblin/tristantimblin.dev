// How he answers before the visitor can type (@whois/chat-protocol/voice):
// a fixed answer's words, by step, from its capability's `emoji`.

import type { Widget } from "@whois/chat-protocol/cards";
import { WORDS, type Step } from "@whois/chat-protocol/voice";
import type { EmojiVoice } from "./capability";

/** A card's headline, as few words as it can: "552.3 mi", "3 days",
 *  "Sinners", "night". Null for a kind with none. */
export function headlineOf(w: Widget): string | null {
	const d = w.data as Record<string, unknown> | undefined;
	if (!d) return null;
	switch (w.kind) {
		case "stat":
			return d.unit ? `${d.display} ${d.unit}` : String(d.display);
		case "tally": {
			const u = d.unit as { one: string; other: string };
			return `${d.display} ${d.value === 1 ? u.one : u.other}`;
		}
		case "list":
			return String((d.items as unknown[]).length);
		case "film":
			return String(d.film);
		case "theme":
			return String(d.preset);
		default:
			return null;
	}
}

/** The fixed answer's words at `step` (below WORDS): the mood alone, then
 *  the key and its word, then the first card's headline and the key. */
export function voiceLine(v: EmojiVoice, step: Step, widgets: Widget[]): string {
	if (step >= WORDS) throw new Error("voiceLine: words are the template's");
	if (step === 0) return v.mood;
	if (step === 1) return `${v.key} ${v.word}`;
	const head = widgets.map(headlineOf).find((h) => h !== null);
	return head ? `${head} ${v.key}` : `${v.key} ${v.word}`;
}
