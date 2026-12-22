// Reading the card@1 widgets the capabilities draw, in their tests.

import type { Widget } from "@whois/chat-protocol/cards";
import type { Frame } from "@whois/chat-protocol/parts/frame";
import type { RowsPart } from "@whois/chat-protocol/parts/rows";

/** A card@1 widget's frame. */
export const frameOf = (w: Widget) => {
	if (w.kind !== "card" || w.v !== 1) throw new Error(`${w.kind}@${w.v} is not a card@1`);
	return w.data as Frame;
};

/** A card@1 widget's rows: its one rows part's. */
export const rowsOf = (w: Widget) => (frameOf(w).parts.find((p) => p.type === "rows") as RowsPart).rows;

/** A card@1 widget's first part of a type. */
export const partOf = <T extends Frame["parts"][number]["type"]>(w: Widget, type: T) =>
	frameOf(w).parts.find((p) => p.type === type) as Extract<Frame["parts"][number], { type: T }>;
