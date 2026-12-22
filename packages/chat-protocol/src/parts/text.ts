// A frame's plain text: what SSH, a screen reader, a client that doesn't
// know card@1 and the evals read. One source: "title: part. part[. caption]",
// or, when a part is lines (a grid), the title and each a line of its own.
// Sources mixed: the title, then a line a part, "source: part". A part's
// words are its old kind's rule less the title (stat@1 and tally@1's,
// entries@1's, seriesWords, calendarRows): the parity test (./text.test.ts)
// holds an upgraded card's text to its old kind's, its few differences
// listed.

import { figureWords, liveLine } from "../cards/body";
import { calendarRows, legendLine } from "../cards/calendar";
import { seriesWords } from "../cards/series";
import { deltaWords, windowLine } from "../cards/tally";
import { historyLine } from "../cards/track";
import type { Frame } from "./frame";
import type { Part } from "./index";
import type { Row } from "./rows";

/** "552.3 mi", a figure as said with its unit. */
const said = (h: { display: string; unit?: string }) => (h.unit ? `${h.display} ${h.unit}` : h.display);

/** "rides: 125, average: 12 mph". */
const pairs = (xs: { label: string; value: string }[]) => xs.map((x) => `${x.label}: ${x.value}`).join(", ");

/** "Quispe (10/10, Peruvian · Madrid): “Really impressive menu…” (https://…)";
 *  with a value, "Dec 7: 1.2 mi (2 rides)". */
export function rowText(r: Row): string {
	const about = [r.lead, r.detail].filter(Boolean).join(", ");
	const head = `${r.title}${r.value ? `: ${r.value}` : ""}${about ? ` (${about})` : ""}`;
	const tail = [r.line && `“${r.line}”`, r.href && `(${r.href})`].filter(Boolean).join(" ");
	return tail ? `${head}: ${tail}` : head;
}

/** One part's words, without the card's title. */
export function partText(p: Part): string {
	switch (p.type) {
		case "figure": {
			let head = p.display ? said({ display: p.display, unit: p.unit }) : "";
			if (p.metric) head += ` (${p.metric})`;
			if (p.window) head += ` (${windowLine({ window: p.window, exact: p.exact ?? true })})`;
			if (p.note) head += ` (${p.note})`;
			return [
				head,
				p.target && `${p.target.label}: ${p.target.display}`,
				p.compare && `${p.compare.label}: ${p.compare.display} (${deltaWords(p.compare.delta)})`,
				p.stats?.length && pairs(p.stats),
			]
				.filter(Boolean)
				.join(". ");
		}
		case "rows":
			return `${p.label ? `${p.label}: ` : ""}${p.rows.map(rowText).join("; ") || "none"}`;
		case "chart":
			return p.ends ? p.ends.join(" to ") : p.series.map(seriesWords).join(". ");
		case "grid":
			return [...calendarRows(p), ...(p.legend?.length ? [legendLine(p.legend)] : [])].join("\n");
		case "body":
			return [
				p.headline && said(p.headline),
				p.live && liveLine(p.live.endedMinutesAgo),
				p.stats?.length && pairs(p.stats.map((s) => ({ label: s.label, value: s.display }))),
				p.legend?.length ? p.legend.map((l) => `${l.label}: ${l.value}`).join("; ") : figureWords(p.groups),
			]
				.filter(Boolean)
				.join(". ");
		case "track": {
			const by = [p.artists, p.album].filter(Boolean).join(" · ");
			return `${p.track}${by ? ` (${by})` : ""}${p.history ? `. ${historyLine(p.history)}` : ""}`;
		}
	}
}

/** A frame's text: its title and its parts' words, then its caption's lines. */
export function frameText(f: Frame): string {
	const lines = [f.caption ?? []].flat();
	const sources = new Set(f.parts.map((p) => p.source).filter(Boolean));
	if (sources.size > 1) return [f.title, ...f.parts.map((p) => `${p.source ?? f.title}: ${partText(p)}`), ...lines].join("\n");
	const words = [...f.parts.map(partText), ...lines];
	if (words.some((w) => w.includes("\n"))) return [f.title, ...words].join("\n");
	return `${f.title}: ${words.join(". ")}`;
}
