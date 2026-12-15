// A response's NDJSON events, collected: for tests of POST /ask.

import { decodeEvents, type AskEvent } from "@whois/chat-protocol/events";

export async function events(res: Response): Promise<AskEvent[]> {
	const out: AskEvent[] = [];
	for await (const e of decodeEvents(res.body!)) out.push(e);
	return out;
}
