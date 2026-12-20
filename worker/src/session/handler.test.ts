// The handler's session routes, and POST /ask in a session.
import { describe, expect, test } from "bun:test";
import { handle, type Env } from "../handler";
import { memoryLoader } from "../core/source";
import { memorySessions } from "../../test-support/memory-session";
import { newSessionId } from "./core";
import { events } from "../../test-support/events";
import { PRESETS } from "@whois/chat-protocol/theme";

const load = memoryLoader(() => "");
const SITE = "https://tristantimblin.dev";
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
		expect(records.get(id)?.view.theme).toEqual(PRESETS.night);
		const w = ev.find((e) => e.type === "widget") as { kind: string; v: number; data: unknown };
		expect(w.kind).toBe("theme");
		expect(w.v).toBe(2);
		expect(w.data).toMatchObject({ theme: PRESETS.night, shared: true });
	});
	test("the session named is the one changed; one that has expired (or never was) is replaced by a new one, named first", async () => {
		const { ns, records } = memorySessions();
		const id = newSessionId();
		await ns.getByName(id).begin("hello", undefined, true);
		await ns.getByName(id).finish(1);
		await events(await handle(ask({ q: "theme sky", session: id }), { SESSION: ns }, { load }));
		expect(records.get(id)?.view.theme).toEqual(PRESETS.sky);
		expect(records.size).toBe(1);
		const gone = newSessionId();
		const ev = await events(await handle(ask({ q: "theme sky", session: gone }), { SESSION: ns }, { load }));
		const fresh = (ev[1] as { session: string }).session;
		expect(fresh).not.toBe(gone);
		expect(records.has(gone)).toBe(false);
		expect(records.get(fresh)?.view.theme).toEqual(PRESETS.sky);
	});
	test("every question runs in a session, even one that changes nothing: named first, with no theme of its own", async () => {
		const { ns, records } = memorySessions();
		const ev = await events(await handle(ask({ q: "help" }), { SESSION: ns }, { load }));
		expect(ev[1]).toMatchObject({ type: "session", turn: 1 });
		expect(records.size).toBe(1);
		expect([...records.values()][0]!.view).toEqual({});
	});
	test("GET /session/<id>: the view, or a 404 for none, expired or not an id", async () => {
		const { ns } = memorySessions();
		const id = newSessionId();
		await ns.getByName(id).apply({ theme: PRESETS.matcha });
		const get = (path: string) => handle(new Request(`https://w${path}`, { headers: { origin: SITE } }), { SESSION: ns }, { load });
		const ok = await get(`/session/${id}`);
		expect(ok.status).toBe(200);
		expect(ok.headers.get("access-control-allow-origin")).toBe(SITE);
		expect(await ok.json()).toMatchObject({ type: "view", view: { theme: PRESETS.matcha } });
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

describe("PUT /session/<id>/theme: the theme card's edit", () => {
	const LATTE = { name: "matcha latte", paper: "#eef0e2", ink: "#2a3122", accent: "#6f8f3a", prompt: "rainbow" };
	const put = (id: string, body: unknown, env: Env) =>
		handle(new Request(`https://w/session/${id}/theme`, { method: "PUT", headers: { origin: SITE, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }), env, { load });
	async function live() {
		const told: unknown[] = [];
		const { ns, records } = memorySessions(undefined, (v) => told.push(v));
		const id = newSessionId();
		await ns.getByName(id).apply({ theme: PRESETS.night });
		told.length = 0;
		return { env: { SESSION: ns } as Env, records, told, id };
	}

	test("a valid theme: kept, broadcast once, answered with the view, CORS as the GET's", async () => {
		const { env, records, told, id } = await live();
		const res = await put(id, LATTE, env);
		expect(res.status).toBe(200);
		expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
		expect(await res.json()).toMatchObject({ type: "view", view: { theme: LATTE } });
		expect(records.get(id)?.view.theme).toEqual(LATTE);
		expect(told).toHaveLength(1);
	});
	test("a bad hex, a bad name, a missing field or an extra one is a 400, and changes nothing", async () => {
		const { env, records, told, id } = await live();
		for (const bad of [{ ...LATTE, paper: "red" }, { ...LATTE, ink: "#2A3122" }, { ...LATTE, name: "<b>x</b>" }, { ...LATTE, extra: 1 }, (({ accent: _, ...t }) => t)(LATTE), "not json"])
			expect((await put(id, bad, env)).status, JSON.stringify(bad)).toBe(400);
		expect(records.get(id)?.view.theme).toEqual(PRESETS.night);
		expect(told).toHaveLength(0);
	});
	test("low contrast is corrected, not refused", async () => {
		const { env, records, id } = await live();
		const res = await put(id, { ...LATTE, ink: "#e8eadc", accent: "#eef0e3" }, env);
		expect(res.status).toBe(200);
		expect(records.get(id)?.view.theme).toEqual({ ...LATTE, ink: "#141414", accent: "#141414" });
	});
	test("an expired session (or none) is a 404, and is not started again", async () => {
		let now = 0;
		const { ns, records } = memorySessions({ now: () => now });
		const id = newSessionId();
		await ns.getByName(id).apply({ theme: PRESETS.night });
		now = 25 * 3_600_000;
		expect((await put(id, LATTE, { SESSION: ns })).status).toBe(404);
		expect((await put(newSessionId(), LATTE, { SESSION: ns })).status).toBe(404);
		expect(records.size).toBe(1);
		expect((await put("nope", LATTE, { SESSION: ns })).status).toBe(404);
	});
	test("only PUT; a browser's preflight allows it", async () => {
		const { env, id } = await live();
		expect((await handle(new Request(`https://w/session/${id}/theme`, { headers: { origin: SITE } }), env, { load })).status).toBe(405);
		const pre = await handle(new Request(`https://w/session/${id}/theme`, { method: "OPTIONS", headers: { origin: SITE } }), env, { load });
		expect(pre.headers.get("access-control-allow-methods")).toContain("PUT");
	});
});
