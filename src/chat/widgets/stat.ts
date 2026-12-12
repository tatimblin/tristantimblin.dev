// stat@1 as DOM: title, the headline with its unit, caption, then the
// secondary figures on one row that wraps.

import { statValue, type StatData } from "../../../worker/src/widgets/stat";
import { el } from "../dom";
import { figures, frame, headline } from "./frame";

export function renderStat(d: StatData): HTMLElement {
	const box = frame(d.name ?? "stat", d.title);
	box.append(headline(statValue(d), d.href));
	if (d.caption) box.append(el("p", "tw-caption", d.caption));
	if (d.items?.length) box.append(figures(d.items));
	return box;
}
