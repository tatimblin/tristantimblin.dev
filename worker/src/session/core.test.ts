import { describe, expect, test } from "bun:test";
import { DEFAULT_VIEW, parseSessionId, SESSION_TTL_MS, SessionId } from "@whois/chat-protocol/session";
import { PRESETS } from "@whois/chat-protocol/theme";
import { alive, changed, fresh, newSessionId } from "./core";
import { sessionFor } from "./port";
import { memorySessions } from "../../test-support/memory-session";

describe("session rules", () => {
	test("a new session is paper and lives a day", () => {
		expect(fresh(1000)).toEqual({ view: DEFAULT_VIEW, expiresAt: 1000 + SESSION_TTL_MS });
	});
	test("expired is gone", () => {
		const r = fresh(0);
		expect(alive(r, SESSION_TTL_MS - 1)).toBe(r);
		expect(alive(r, SESSION_TTL_MS)).toBeNull();
		expect(alive(undefined, 0)).toBeNull();
	});
	test("a change merges, is checked, and pushes the expiry a full day from now", () => {
		const r = changed(fresh(0), { theme: PRESETS.night }, 5000);
		expect(r).toEqual({ view: { theme: PRESETS.night }, expiresAt: 5000 + SESSION_TTL_MS });
		expect(() => changed(r, { theme: { paper: "red" } }, 6000)).toThrow();
		expect(() => changed(r, { theme: { name: "<b>" } }, 6000)).toThrow();
		expect(changed(null, { theme: PRESETS.sky }, 0).view.theme).toEqual(PRESETS.sky);
	});
	test("a partial theme merges over the session's: the prompt alone keeps the colours, the colours alone keep the prompt", () => {
		const a = changed(changed(null, { theme: PRESETS.night }, 0), { theme: { prompt: "rainbow" } }, 1);
		expect(a.view.theme).toEqual({ ...PRESETS.night, prompt: "rainbow" });
		expect(() => changed(a, { theme: { prompt: "neon" as never } }, 2)).toThrow();
		const { prompt: _, ...matcha } = PRESETS.matcha;
		expect(changed(a, { theme: matcha }, 3).view.theme).toEqual({ ...PRESETS.matcha, prompt: "rainbow" });
		expect(changed(null, {}, 0).view).toEqual(DEFAULT_VIEW);
	});
	test("a record an older Worker kept (a preset's name for a theme) is dropped, not migrated", () => {
		const old = { view: { theme: "night", prompt: { style: "rainbow" } }, expiresAt: SESSION_TTL_MS } as never;
		expect(alive(old, 0)).toBeNull();
	});
	test("ids are 128 random bits, base64url, and only ids pass", () => {
		const a = newSessionId();
		expect(SessionId.safeParse(a).success).toBe(true);
		expect(a).not.toBe(newSessionId());
		expect(parseSessionId(a)).toBe(a);
		expect(parseSessionId("../x")).toBeNull();
		expect(parseSessionId(42)).toBeNull();
	});
});

describe("sessionFor", () => {
	test("opens nothing until a tool asks, then a new session; used says which", async () => {
		const { ns, records } = memorySessions();
		const s = sessionFor(ns, undefined)!;
		expect(s.used()).toBeNull();
		expect(records.size).toBe(0);
		const port = s.open();
		await port.apply({ theme: PRESETS.matcha });
		expect(s.used()?.id).toBe(port.id);
		expect(s.used()?.view.view.theme).toEqual(PRESETS.matcha);
		expect(records.get(port.id)?.view.theme).toEqual(PRESETS.matcha);
	});
	test("the session named, when it's an id; a malformed one gets a new one", async () => {
		const { ns } = memorySessions();
		const id = newSessionId();
		expect(sessionFor(ns, id)!.open().id).toBe(id);
		expect(sessionFor(ns, "nope")!.open().id).not.toBe("nope");
	});
	test("no binding, no session", () => {
		expect(sessionFor(undefined, newSessionId())).toBeUndefined();
	});
	test("an expired session reads as none, and a change starts it again", async () => {
		let now = 0;
		const { ns } = memorySessions({ now: () => now });
		const id = newSessionId();
		await ns.getByName(id).apply({ theme: PRESETS.night });
		now = SESSION_TTL_MS + 1;
		expect(await ns.getByName(id).read()).toBeNull();
		expect((await ns.getByName(id).apply({ theme: PRESETS.sky })).view.theme).toEqual(PRESETS.sky);
	});
});

describe("SessionState: an agent's turn", () => {
	test("begin starts the session and gives its conversation; finish keeps the next, and answers the view", async () => {
		const { ns, records } = memorySessions();
		const id = newSessionId();
		const stub = ns.getByName(id);
		expect(await stub.begin()).toMatchObject({ view: { view: { theme: PRESETS.paper } }, agent: null });
		await stub.apply({ theme: PRESETS.night });
		expect((await stub.finish({ turn: 1 }))?.view.theme).toEqual(PRESETS.night);
		expect((await stub.begin()).agent).toEqual({ turn: 1 });
		await stub.finish(null);
		expect(records.get(id)).not.toHaveProperty("agent");
	});
	test("finish keeps nothing in a session that has expired", async () => {
		let now = 0;
		const { ns, records } = memorySessions({ now: () => now });
		const id = newSessionId();
		await ns.getByName(id).begin();
		now = SESSION_TTL_MS + 1;
		expect(await ns.getByName(id).finish({ turn: 1 })).toBeNull();
		expect(records.get(id)?.agent).toBeUndefined();
	});
});
