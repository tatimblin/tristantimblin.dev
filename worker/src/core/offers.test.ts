import { describe, expect, test } from "bun:test";
import { card } from "@whois/chat-protocol/cards/card";
import type { Widget } from "@whois/chat-protocol/cards";
import { theme } from "@whois/chat-protocol/cards";
import { FIXTURES } from "@whois/chat-protocol/cards/fixtures";
import { checkEvent } from "@whois/chat-protocol/events";
import { offerBook, type Offered } from "./offers";

const fig = (title: string, display: string, source = "rides"): Widget => card.make({ name: "x", title, parts: [{ type: "figure", source, display }] });
const offered = (source: string, key: string, defaults: Widget[], others: Offered["others"] = [], line = "c1"): Offered => ({ source, key, defaults, others, line });
const counter = () => {
	let n = 0;
	return () => `w${++n}`;
};

describe("offerBook: ids, defaults, caps", () => {
	test("ids are the source and key in call order, .2 on a repeat; only drawn defaults say default", () => {
		const b = offerBook();
		const wid = counter();
		const a = b.take(offered("rides", "total", [fig("bay wheels · lifetime", "552.3")], [{ key: "week", label: "last 7 days", widget: fig("bay wheels · last 7 days", "12") }]), wid);
		expect(a.listed).toEqual([
			{ id: "rides.total", type: "figure", label: "lifetime", default: true },
			{ id: "rides.week", type: "figure", label: "last 7 days" },
		]);
		expect(a.draw.map((d) => d.id)).toEqual(["w1"]);
		const again = b.take(offered("rides", "total", [fig("bay wheels · october", "40")]), wid);
		expect(again.listed[0]!.id).toBe("rides.total.2");
		expect(b.texts()).toHaveLength(3);
	});
	test("the caps on the defaults: two from one source, three across sources; a duplicate never draws", () => {
		const b = offerBook();
		const wid = counter();
		const drew = (o: Offered) => b.take(o, wid).draw.length;
		expect(drew(offered("rides", "a", [fig("bay wheels · a", "1")]))).toBe(1);
		expect(drew(offered("rides", "a", [fig("bay wheels · a", "1")]))).toBe(0);
		expect(drew(offered("rides", "b", [fig("bay wheels · b", "2")]))).toBe(1);
		expect(drew(offered("rides", "c", [fig("bay wheels · c", "3")]))).toBe(0);
		expect(drew(offered("music", "d", [fig("spotify · d", "4", "music")]))).toBe(1);
		expect(drew(offered("code", "e", [fig("github · e", "5", "code")]))).toBe(0);
	});
	test("a default that isn't a card@1 (the theme) draws as always and is never offered", () => {
		const b = offerBook();
		const t = theme.make(FIXTURES["theme@2"]!.full as never);
		const r = b.take(offered("theme", "card", [t]), counter());
		expect([r.draw.length, r.listed, b.size]).toEqual([1, [], 0]);
	});
});

describe("offerBook: show", () => {
	const book = () => {
		const b = offerBook();
		const wid = counter();
		b.take(offered("rides", "total", [fig("bay wheels · lifetime", "552.3")], [{ key: "week", label: "last 7 days", widget: fig("bay wheels · last 7 days", "12") }], "c1"), wid);
		b.take(offered("music", "now", [fig("spotify · now playing", "New Slang", "music")], [], "c2"), wid);
		return { b, wid };
	};
	test("one block shown is its own card, as the tool built it", () => {
		const { b, wid } = book();
		const { events } = b.show({ ids: ["rides.week"] }, wid);
		expect((events[1] as { data: unknown }).data).toEqual(fig("bay wheels · last 7 days", "12").data);
	});
	test("another block: the other defaults off first, then the first default's card replaced in place", () => {
		const { b, wid } = book();
		const { events, said } = b.show({ ids: ["rides.week"] }, wid);
		expect(events.map((e) => [e.type, "id" in e ? e.id : ""])).toEqual([
			["remove", "w2"],
			["widget", "w1"],
		]);
		expect(events[1]).toMatchObject({ tool: "c1", text: "bay wheels · last 7 days: 12" });
		expect(said).toBe("Shown: rides.week (figure, last 7 days)");
		for (const e of events) checkEvent(e);
	});
	test("across sources: one card, titled by the sources' names, each part under its source and label", () => {
		const { b, wid } = book();
		const { events } = b.show({ ids: ["music.now", "rides.total"] }, wid);
		const w = events[1] as Extract<(typeof events)[number], { type: "widget" }>;
		expect(w.data).toMatchObject({ title: "spotify + bay wheels", parts: [{ source: "music", label: "now playing" }, { source: "rides", label: "lifetime" }] });
		expect(w.text).toBe("spotify + bay wheels\nmusic: New Slang\nrides: 552.3");
		expect(events[0]).toEqual({ type: "remove", id: "w2" });
	});
	test("the defaults as they are: nothing to change", () => {
		const { b, wid } = book();
		expect(b.show({ ids: ["rides.total", "music.now"] }, wid).events).toEqual([]);
	});
	test("[] is no card: every default comes off", () => {
		const { b, wid } = book();
		const r = b.show({ ids: [] }, wid);
		expect(r.events).toEqual([
			{ type: "remove", id: "w1" },
			{ type: "remove", id: "w2" },
		]);
		expect(r.said).toBe("Shown: no card");
	});
	test("an id not offered this turn (stale, made up, an earlier turn's), or one twice: the defaults stay", () => {
		const { b, wid } = book();
		expect(b.show({ ids: ["rides.total.2"] }, wid)).toMatchObject({ events: [], ok: false, said: "Not shown: rides.total.2 wasn't offered this turn, so the default card stays." });
		expect(b.show({ ids: ["a", "b", "c", "d"] }, wid).ok).toBe(false);
		expect(b.show({ ids: ["rides.week", "rides.week"] }, wid).events).toEqual([]);
		expect(offerBook().show({ ids: ["rides.total"] }, wid).said).toStartWith("Nothing to show");
	});
	test("more than three ids parse; the caps take the first that fit", () => {
		const { b, wid } = book();
		expect(b.show({ ids: ["rides.week", "music.now", "rides.total", "x"] }, wid).said).toStartWith("Not shown: x");
		expect(b.show({ ids: ["rides.week", "rides.total", "music.now"] }, wid).said).toBe("Shown: rides.week (figure, last 7 days); rides.total (figure, lifetime); music.now (figure, now playing)");
	});
	test("combined, the cards keep their caption lines", () => {
		const b = offerBook();
		const wid = counter();
		const cap = (title: string, caption: string, source: string) => card.make({ title, parts: [{ type: "figure", source, display: "1" }], caption });
		b.take(offered("rides", "a", [cap("bay wheels · a", "12 mi in all", "rides")]), wid);
		b.take(offered("music", "b", [cap("spotify · b", "since March", "music")]), wid);
		const w = b.show({ ids: ["music.b", "rides.a"] }, wid).events.at(-1) as { data: { caption: string[] } };
		expect(w.data.caption).toEqual(["since March", "12 mi in all"]);
	});
	test("past the caps: the first that fit (two from one source)", () => {
		const b = offerBook();
		const wid = counter();
		b.take(offered("rides", "a", [fig("bay wheels · a", "1")], [{ key: "b", label: "b", widget: fig("bay wheels · b", "2") }, { key: "c", label: "c", widget: fig("bay wheels · c", "3") }]), wid);
		const { said } = b.show({ ids: ["rides.a", "rides.b", "rides.c"] }, wid);
		expect(said).toBe("Shown: rides.a (figure, a); rides.b (figure, b)");
	});
});
