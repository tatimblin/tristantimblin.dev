// A grid part: calendar@1's cells in rows, its heads and its legend; its
// stats are a figure part beside it.

import * as z from "zod/mini";
import { CALENDAR_GRID, cellsFitColumns } from "../cards/calendar";

export const GridPart = z.object({ type: z.literal("grid"), ...CALENDAR_GRID }).check(cellsFitColumns);
export type GridPart = z.infer<typeof GridPart>;
