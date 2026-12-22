// kind "card" v1: a frame around one to four parts (../parts: figure,
// rows, chart, grid, and the body and track specials), the one kind the
// tools draw in as they move off the old ones. Its data is the frame; its
// text is the frame's words (../parts/text.ts). A new part type, or a part
// that changes meaning, is card@2; an old event of any other kind still
// draws, through ../parts/upgrade.ts.
//
//   ╭┄ AMC · seen ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╮
//   ┆ ▯  Sat, Nov 21   You Can See Everything ┆   (rows, images form)
//   ┆                  Drama               ┆
//   ┆ ▯  Tue, Nov 17   Hamnet              ┆
//   ╰┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄╯

import { Frame, readFrame } from "../parts/frame";
import { frameText } from "../parts/text";
import { defineCard } from "./define";

export const card = defineCard({ kind: "card", v: 1, schema: Frame, read: readFrame, text: frameText });
