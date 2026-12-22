// The body part, a special: body@1's muscle figure and its side column (the
// live line, the headline and stats, the legend). Its line under the figure
// is a chart part.

import * as z from "zod/mini";
import { BodyData } from "../cards/body";

export const BodyPart = z.extend(z.omit(BodyData, { name: true, title: true, line: true, caption: true }), { type: z.literal("body") });
export type BodyPart = z.infer<typeof BodyPart>;
