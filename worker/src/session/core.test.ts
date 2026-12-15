import { describe, expect, test } from "bun:test";
import { DEFAULT_PROMPT, DEFAULT_VIEW, parseSessionId, SESSION_TTL_MS, SessionId } from "@whois/chat-protocol/session";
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
		const r = changed(fresh(0), { theme: "night" }, 5000);
		expect(r).toEqual({ view: { ...DEFAULT_VIEW, theme: "night" }, expiresAt: 5000 + SESSION_TTL_MS });
		expect(() => changed(r, { theme: "neon" as never }, 6000)).toThrow();
		expect(changed(null, { theme: "sky" }, 0).view.theme).toBe("sky");
	});
	test("the prompt's style changes and keeps the theme; an older Worker's settings are dropped", () => {
		const a = changed(changed(null, { theme: "night" }, 0), { prompt: { style: "rainbow" } }, 1);
		expect(a.view).toEqual({ theme: "night", prompt: { style: "rainbow" } });
		expect(() => changed(a, { prompt: { style: "neon" as never } }, 2)).toThrow();
		const old = { ...a, view: { theme: "sky", prompt: { style: "rainbow", lines: 1, transient: false, accent: 76 } } } as never;
		expect(changed(old, { theme: "matcha" }, 3).view).toEqual({ theme: "matcha", prompt: { style: "rainbow" } });
		expect(changed(null, {}, 0).view.prompt).toEqual(DEFAULT_PROMPT);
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
		await port.apply({ theme: "matcha" });
		expect(s.used()?.id).toBe(port.id);
		expect(s.used()?.view.view.theme).toBe("matcha");
		expect(records.get(port.id)?.view.theme).toBe("matcha");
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
		await ns.getByName(id).apply({ theme: "night" });
		now = SESSION_TTL_MS + 1;
		expect(await ns.getByName(id).read()).toBeNull();
		expect((await ns.getByName(id).apply({ theme: "sky" })).view.theme).toBe("sky");
	});
});

describe("SessionState: an agent's turn", () => {
	test("begin starts the session and gives its conversation; finish keeps the next, and answers the view", async () => {
		const { ns, records } = memorySessions();
		const id = newSessionId();
		const stub = ns.getByName(id);
		expect(await stub.begin()).toMatchObject({ view: { view: { theme: "paper" } }, agent: null });
		await stub.apply({ theme: "night" });
		expect((await stub.finish({ turn: 1 }))?.view.theme).toBe("night");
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
