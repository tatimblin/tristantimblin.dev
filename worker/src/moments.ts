// Moments' producers (@whois/chat-protocol/moments), a named entrypoint the
// Data Worker calls over its ASK service binding (data/wrangler.jsonc); it
// isn't reachable from the web. Each builds the moment's card the way the
// tool would (live/core.ts) and hands it to the site's Live object, which
// sends it to every open /chat page.

import { WorkerEntrypoint } from "cloudflare:workers";
import { localDate } from "@whois/domain/time";
import type { Env } from "./handler";
import { workoutMoment } from "./live/core";
import { workerLoader } from "./load";
import { hevySession } from "./sources/hevy";

export class Moments extends WorkerEntrypoint<Env> {
	/** A workout was saved (Hevy's webhook): posted if it's fresh. */
	async workout(id: string): Promise<boolean> {
		const { DATA, LIVE } = this.env;
		if (!DATA || !LIVE) return false;
		const { session } = await workerLoader({ data: DATA })(hevySession, { id });
		const m = workoutMoment(id, session, localDate(), Date.now());
		if (m) await LIVE.getByName("site").put(m);
		return !!m;
	}
}
