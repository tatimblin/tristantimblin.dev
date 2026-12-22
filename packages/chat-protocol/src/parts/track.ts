// The track part, a special: track@1's now playing, its live bar and its
// history line.

import * as z from "zod/mini";
import { PartMeta } from "../cards/schema";
import { TrackData } from "../cards/track";

export const TrackPart = z.extend(z.omit(TrackData, { name: true, title: true }), { type: z.literal("track"), ...PartMeta });
export type TrackPart = z.infer<typeof TrackPart>;
