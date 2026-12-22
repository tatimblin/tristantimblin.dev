// A part as DOM, by its type: the elements it puts in its card's body.

import type { Child } from "@whois/design-system/dom";
import type { Part } from "@whois/chat-protocol/parts";
import { bodyPart } from "./body";
import { chartPart } from "./chart";
import { figurePart } from "./figure";
import { gridPart } from "./grid";
import { rowsPart } from "./rows";
import { trackPart } from "./track";

/** `beside`: a figure shares its card with a chart, a grid or a body. */
export function drawPart(p: Part, beside: boolean): Child[] {
	switch (p.type) {
		case "figure":
			return figurePart(p, beside);
		case "rows":
			return rowsPart(p);
		case "chart":
			return chartPart(p);
		case "grid":
			return gridPart(p);
		case "body":
			return bodyPart(p);
		case "track":
			return [trackPart(p)];
	}
}
