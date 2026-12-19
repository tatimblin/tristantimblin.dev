// Moments' producers (@whois/chat-protocol/moments), a named entrypoint the
// Data Worker calls over its ASK service binding (data/wrangler.jsonc); it
// isn't reachable from the web. Each builds the moment's card the way the
// tool would (live/core.ts) and hands it to the site's Live object, which
// sends it to every open /chat page.

import { WorkerEntrypoint } from "cloudflare:workers";
import { localDate } from "@whois/domain/time";
import type { Env } from "./handler";
import { releaseMoment, workoutMoment } from "./live/core";
import { workerLoader } from "./load";
import { githubReleases } from "./sources/github";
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

	/** A release was published (GitHub's webhook, stored first): the newest
	 *  one stored is posted if it's fresh, in place of any older one. The
	 *  newest, not the one delivered: a late delivery never displaces it. */
	async release(): Promise<boolean> {
		const { DATA, LIVE } = this.env;
		if (!DATA || !LIVE) return false;
		const { releases } = await workerLoader({ data: DATA })(githubReleases, { limit: 1 });
		const m = releaseMoment(releases[0], Date.now());
		if (m) await LIVE.getByName("site").put(m);
		return !!m;
	}
}
