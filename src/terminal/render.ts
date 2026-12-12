// Pure pieces of the terminal page's drawing (client.ts), kept apart so they
// can be unit tested without a browser.

import { widgetData, type ToolEvent, type WidgetEvent } from "../../worker/src/core/events";
import type { BoxData } from "../../worker/src/widgets/box";
import type { ListData } from "../../worker/src/widgets/list";
import { statValue, type StatData } from "../../worker/src/widgets/stat";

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

/** What the page's bare box draws: a title, maybe a headline, a caption, a
 *  short list on one row, and a link. `name` is its CSS hook (`tw-biking`).
 *  Every kind the page knows comes down to this until the DOM transcript
 *  (Phase 2) draws each kind its own way. */
export interface BoxView {
	name: string;
	title: string;
	value?: string;
	caption?: string;
	items?: { label: string; value: string }[];
	href?: string;
}

/** Terminal rows a bare widget takes: title, value, caption, then the list
 *  on one more row, plus a row of air. */
export const widgetRows = (d: Pick<BoxView, "items">) => 4 + (d.items?.length ? 1 : 0);

/** A known kind's data as the bare box, or null for a kind the page can't
 *  draw (or data that doesn't fit it). */
function boxView(w: WidgetEvent): BoxView | null {
	const key = `${w.kind}@${w.v}`;
	if (key === "box@1") return widgetData<BoxData>(w);
	if (key === "stat@1") {
		const d = widgetData<StatData>(w);
		if (!d) return null;
		return { name: d.name ?? w.kind, title: d.title, value: statValue(d), caption: d.caption, items: d.items, href: d.href };
	}
	if (key === "list@1") {
		const d = widgetData<ListData>(w);
		if (!d) return null;
		const items = d.items.map((i) => ({ label: i.label, value: [i.value, i.detail].filter(Boolean).join(" ") }));
		return { name: d.name ?? w.kind, title: d.title, caption: d.caption, items };
	}
	return null;
}

/** How the terminal shows a widget: nothing yet while it loads, a box when
 *  it's a kind the page draws (box, stat, list) and its data fits, and
 *  otherwise its plain `text` (an error dimmed): an unknown kind or a bad
 *  shape still says something. */
export function widgetView(w: WidgetEvent): { box: BoxView } | { text: string; dim: boolean } | null {
	if (w.status === "loading") return null;
	if (w.status === "error") return { text: w.text, dim: true };
	const box = boxView(w);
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
