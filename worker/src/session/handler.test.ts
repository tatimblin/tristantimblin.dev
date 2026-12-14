// The handler's session routes, and POST /ask in a session.
import { describe, expect, test } from "bun:test";
import { decodeEvents, type AskEvent } from "@whois/chat-protocol/events";
import { handle, type Env } from "../handler";
import { memoryLoader } from "../core/source";
import { memorySessions } from "../../test-support/memory-session";
import { newSessionId } from "./core";

const load = memoryLoader(() => "");
const SITE = "https://tristantimblin.dev";
const events = async (res: Response) => {
	const out: AskEvent[] = [];
	for await (const e of decodeEvents(res.body!)) out.push(e);
	return out;
};
const ask = (body: Record<string, unknown>) =>
	new Request("https://w/ask", { method: "POST", headers: { origin: SITE }, body: JSON.stringify(body) });

describe("sessions over /ask", () => {
	test("a theme change opens a session, keeps it there, and the answer names it", async () => {
		const { ns, records } = memorySessions();
		const env: Env = { SESSION: ns };
		const ev = await events(await handle(ask({ q: "theme night" }), env, { load }));
		const s = ev.find((e) => e.type === "session");
		expect(s).toBeDefined();
		expect(ev.at(-1)).toEqual({ type: "done" });
		const id = (s as { session: string }).session;
		expect(records.get(id)?.view.theme).toBe("night");
		const w = ev.find((e) => e.type === "widget") as { kind: string; data: { preset: string; shared: boolean } };
		expect(w.kind).toBe("theme");
		expect(w.data).toMatchObject({ preset: "night", shared: true });
	});
	test("the session named is the one changed", async () => {
		const { ns, records } = memorySessions();
		const id = newSessionId();
		await events(await handle(ask({ q: "theme sky", session: id }), { SESSION: ns }, { load }));
		expect(records.get(id)?.view.theme).toBe("sky");
		expect(records.size).toBe(1);
	});
	test("a question that changes nothing opens nothing", async () => {
		const { ns, records } = memorySessions();
		const ev = await events(await handle(ask({ q: "help" }), { SESSION: ns }, { load }));
		expect(ev.some((e) => e.type === "session")).toBe(false);
		expect(records.size).toBe(0);
	});
	test("GET /session/<id>: the view, or a 404 for none, expired or not an id", async () => {
		const { ns } = memorySessions();
		const id = newSessionId();
		await ns.getByName(id).apply({ theme: "matcha" });
		const get = (path: string) => handle(new Request(`https://w${path}`, { headers: { origin: SITE } }), { SESSION: ns }, { load });
		const ok = await get(`/session/${id}`);
		expect(ok.status).toBe(200);
		expect(ok.headers.get("access-control-allow-origin")).toBe(SITE);
		expect(await ok.json()).toMatchObject({ type: "view", view: { theme: "matcha" } });
		expect((await get(`/session/${newSessionId()}`)).status).toBe(404);
		expect((await get("/session/nope")).status).toBe(404);
	});
	test("the live socket only for an allowed origin", async () => {
		const { ns } = memorySessions();
		const id = newSessionId();
		const res = await handle(new Request(`https://w/session/${id}/live`, { headers: { origin: "https://evil.example", upgrade: "websocket" } }), { SESSION: ns }, { load });
		expect(res.status).toBe(403);
	});
	test("no binding: no session routes, and a theme changes only the page", async () => {
		expect((await handle(new Request(`https://w/session/${newSessionId()}`), {}, { load })).status).toBe(404);
		const ev = await events(await handle(ask({ q: "theme night" }), {}, { load }));
		expect(ev.some((e) => e.type === "session")).toBe(false);
		expect((ev.find((e) => e.type === "widget") as { data: { shared: boolean } }).data.shared).toBe(false);
	});
});
