// The zod pieces more than one source's schemas are built from, so a day
// means the same thing in every answer, on both sides of the RPC edge.

import { z } from "zod";

/** A day as the Data Worker writes it, "2026-12-09". */
export const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
