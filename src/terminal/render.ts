// Pure pieces of the terminal page's drawing (client.ts), kept apart so they
// can be unit tested without a browser.

import { widgetData, type BoxData, type ToolEvent, type WidgetEvent } from "../../worker/src/core/events";

export const DIM = "\x1b[2m";
export const RESET = "\x1b[0m";
/** The prompt's accent: ANSI blue, which the page maps to the link colour. */
export const ACCENT = "\x1b[34m";

/** Cells body text is indented by; headings and widgets line up with it. */
export const INDENT = 2;

/** Text without its escape codes, for measuring. */
export const visible = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

/** Word-wraps `text` to `cols`, each line indented by `indent` spaces. A
 *  word longer than a line is split. Escape codes don't count toward width. */
export function wrapText(text: string, cols: number, indent = INDENT): string[] {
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
export function toolLine(e: Pick<ToolEvent, "name" | "args">): string {
	const args = Object.entries(e.args)
		.map(([k, v]) => `${k}: ${v}`)
		.join(", ");
	return `${" ".repeat(INDENT)}${DIM}▸ ${e.name}(${args})${RESET}`;
}

/** Terminal rows a bare widget takes: title, value, caption, then the list
 *  on one more row, plus a row of air. */
export const widgetRows = (d: BoxData) => 4 + (d.items?.length ? 1 : 0);

/** How the terminal shows a widget: nothing yet while it loads, the box when
 *  it's a ready box whose data fits, and otherwise its plain `text` (an
 *  error dimmed): an unknown kind or a bad shape still says something. */
export function widgetView(w: WidgetEvent): { box: BoxData } | { text: string; dim: boolean } | null {
	if (w.status === "loading") return null;
	if (w.status === "error") return { text: w.text, dim: true };
	const box = w.kind === "box" && w.v === 1 ? widgetData<BoxData>(w) : null;
	return box ? { box } : { text: w.text, dim: false };
}

/** Only absolute https links are drawn. */
export const safeHref = (href: string | undefined) => {
	if (!href) return undefined;
	try {
		return new URL(href).protocol === "https:" ? href : undefined;
	} catch {
		return undefined;
	}
};
