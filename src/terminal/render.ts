// Pure pieces of the terminal page's drawing (client.ts), kept apart so they
// can be unit tested without a browser.

import type { AskEvent, WidgetEvent } from "../../worker/src/core/events";

export const DIM = "\x1b[2m";
export const RESET = "\x1b[0m";
/** The prompt's accent: ANSI blue, which the page maps to the link colour. */
export const ACCENT = "\x1b[34m";

/** Text without its escape codes, for measuring. */
export const visible = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

/** Word-wraps `text` to `cols`, each line indented by `indent` spaces. A
 *  word longer than a line is split. Escape codes don't count toward width. */
export function wrapText(text: string, cols: number, indent = 2): string[] {
	const max = Math.max(10, cols - indent - 1);
	const lines: string[] = [];
	for (const para of text.split("\n")) {
		let cur = "";
		for (let word of para.split(/\s+/).filter(Boolean)) {
			while (visible(word).length > max) {
				if (cur) lines.push(cur), (cur = "");
				lines.push(word.slice(0, max));
				word = word.slice(max);
			}
			if (cur && visible(cur).length + 1 + visible(word).length > max) lines.push(cur), (cur = word);
			else cur = cur ? `${cur} ${word}` : word;
		}
		lines.push(cur);
	}
	return lines.map((l) => (l ? " ".repeat(indent) + l : ""));
}

/** The dim line that shows a tool ran: "▸ rides(month: 2026-11)". */
export function toolLine(e: Extract<AskEvent, { type: "tool" }>): string {
	const args = Object.entries(e.args)
		.map(([k, v]) => `${k}: ${v}`)
		.join(", ");
	return `  ${DIM}▸ ${e.name}(${args})${RESET}`;
}

/** Terminal rows a bare widget takes: title, value, caption, then the list
 *  on one more row, plus a row of air. */
export const widgetRows = (w: WidgetEvent) => 4 + (w.items?.length ? 1 : 0);

/** Only absolute https links are drawn. */
export const safeHref = (href: string | undefined) => {
	if (!href) return undefined;
	try {
		return new URL(href).protocol === "https:" ? href : undefined;
	} catch {
		return undefined;
	}
};

/** An OSC 8 hyperlink: xterm makes the text clickable. */
export const osc8 = (text: string, href: string) => `\x1b]8;;${href}\x07${text}\x1b]8;;\x07`;
