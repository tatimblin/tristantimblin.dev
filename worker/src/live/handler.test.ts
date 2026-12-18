// The handler's /live route: the site's moments' socket.
import { describe, expect, test } from "bun:test";
import { handle, type Env } from "../handler";
import { memoryLoader } from "../core/source";

const load = memoryLoader(() => "");
const live = (origin: string) => new Request("https://w/live", { headers: { origin, upgrade: "websocket" } });

describe("/live", () => {
	const reached: Request[] = [];
	const LIVE: Env["LIVE"] = {
		getByName: () => ({
			put: async () => {},
			fetch: async (req) => (reached.push(req), new Response("socket")),
		}),
	};
	test("an allowed origin reaches the site's object", async () => {
		const res = await handle(live("https://tristantimblin.dev"), { LIVE }, { load });
		expect(await res.text()).toBe("socket");
		expect(reached).toHaveLength(1);
	});
	test("another origin: forbidden; no binding: not found", async () => {
		expect((await handle(live("https://evil.example"), { LIVE }, { load })).status).toBe(403);
		expect((await handle(live("https://tristantimblin.dev"), {}, { load })).status).toBe(404);
	});
});
