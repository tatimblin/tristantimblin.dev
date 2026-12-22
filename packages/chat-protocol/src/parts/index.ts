// A card's parts (the design's "blocks"; @whois/chat-protocol/blocks is the
// stream's reducer): the general ones (figure, rows, chart, grid) and the
// specials (body, track). A card is a frame around a few (./frame.ts), and
// the old kinds become frames through ./upgrade.ts. DOM-free, as the cards
// are; the page draws them in src/chat/cards.

import * as z from "zod/mini";
import { BodyPart } from "./body";
import { ChartPart } from "./chart";
import { FigurePart } from "./figure";
import { GridPart } from "./grid";
import { RowsPart } from "./rows";
import { TrackPart } from "./track";

export { BodyPart, ChartPart, FigurePart, GridPart, RowsPart, TrackPart };

/** Each part's schema, by its `type`. */
export const PARTS = { figure: FigurePart, rows: RowsPart, chart: ChartPart, grid: GridPart, body: BodyPart, track: TrackPart } as const;

export const Part = z.discriminatedUnion("type", [FigurePart, RowsPart, ChartPart, GridPart, BodyPart, TrackPart]);
export type Part = z.input<typeof Part>;
