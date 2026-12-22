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
