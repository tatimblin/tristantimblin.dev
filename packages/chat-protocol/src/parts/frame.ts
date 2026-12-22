// A card as a frame around a few parts: its header (`title`), one to four
// parts, then its caption's lines. `name` is the styling hook, as on every
// kind.

import * as z from "zod/mini";
import { WidgetName } from "../cards/schema";
import { Part } from "./index";

const Line = z.string().check(z.minLength(1));

export const Frame = z.object({
	name: z.optional(WidgetName),
	title: Line,
	parts: z.array(Part).check(z.minLength(1), z.maxLength(4)),
	caption: z.optional(z.union([Line, z.array(Line).check(z.minLength(1))])),
});
/** A frame as built (an upgrade's); a parsed one is one too. */
export type Frame = z.input<typeof Frame>;

/** A frame as a client reads one sent to it: each part on its own, so a
 *  part it can't read is left out and the rest still draw; null when the
 *  frame itself doesn't fit or no part is left. (A new part type is a new
 *  card@v, so this is for a part that fails its schema, not for types.) */
export function readFrame(raw: unknown): z.output<typeof Frame> | null {
	const head = z.extend(Frame, { parts: z.array(z.unknown()).check(z.minLength(1), z.maxLength(4)) }).safeParse(raw);
	if (!head.success) return null;
	const parts = head.data.parts.flatMap((p) => {
		const r = Part.safeParse(p);
		return r.success ? [r.data] : [];
	});
	return parts.length ? { ...head.data, parts } : null;
}
