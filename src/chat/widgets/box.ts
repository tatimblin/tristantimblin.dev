// box@1 as DOM: title, headline, caption, its short list on one wrapping row.

import type { BoxData } from "../../../worker/src/widgets/box";
import { el } from "../dom";
import { figures, frame, headline } from "./frame";

export function renderBox(d: BoxData): HTMLElement {
	const box = frame(d.name, d.title);
	box.append(headline(d.value, d.href));
	if (d.caption) box.append(el("p", "tw-caption", d.caption));
	if (d.items?.length) box.append(figures(d.items));
	return box;
}
