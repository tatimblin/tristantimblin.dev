// A turn with CHAT_SHOW on, answered by the Worker's own loop (core/ask.ts,
// ai/converse.ts) on the evals' stub data, with Claude scripted: the rides
// total is the default card, then the words and a show of the last 7 days
// in the same reply. Prints its events as JSON, for tests/chat-show.spec.ts
// (bun, which the suite runs the stub Worker with, runs it).
//
//   bun tests/fixtures/show-turn.ts [mixed]
//
// `mixed`: the show combines music's now playing with the rides total.

import { readFileSync } from "node:fs";
import { ask } from "../../worker/src/core/ask";
import { claudeModel } from "../../worker/src/ai/converse";
import { memoryLoader } from "../../worker/src/core/source";
import { checkEvent, type AskEvent } from "@whois/chat-protocol/events";
import { fakeStream, text, use } from "../../worker/test-support/fake-stream";
import { rideStub, stubLive } from "../../worker/test-support/data-stub";

const csv = readFileSync(new URL("../../src/data/bike-stats.csv", import.meta.url), "utf8");
const load = memoryLoader(() => "", { live: stubLive(), rpc: rideStub(csv) });
const mixed = process.argv[2] === "mixed";
const rides = use("stats", { source: "rides", metric: "miles", by: "total", period: "all_time" }, "toolu_1");
const steps = mixed
	? [{ content: [rides, use("now", { source: "music" }, "toolu_2")] }, { content: [text("Riding, mostly, with a song on."), use("show", { ids: ["music.now", "rides.total"] }, "toolu_3")] }]
	: [{ content: [rides] }, { content: [text("Steady, a few short rides through the week, nothing long, and the weekend was quieter."), use("show", { ids: ["rides.week"] }, "toolu_2")] }];
const out: AskEvent[] = [];
for await (const e of ask("how was your riding this week?", load, { today: "2026-12-12", model: claudeModel(fakeStream(...steps).stream, () => {}, { show: true }) })) out.push(checkEvent(e));
console.log(JSON.stringify(out));
