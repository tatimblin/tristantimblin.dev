import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { TrackData } from "@whois/chat-protocol/cards/track";
import { clock, drawTrack, END_GRACE_MS, outOfDate, position } from "./cards/track";
import { answerTrack, feedTrack, HOLD_MS, LIVE_FOR, liveTracks, REFRESH_MS, type Feed } from "./live-track";

/* Just enough of a document for a card: elements with attributes, classes,
   a dataset, children, a parent (for replaceWith and isConnected), and
   querySelector by one class. */
class FakeElement {
	attrs = new Map<string, string>();
	dataset: Record<string, string> = {};
	children: (FakeElement | string)[] = [];
	parent: FakeElement | null = null;
	/** The root a test attaches the slot to. */
	root = false;
	classList = {
		add: (c: string) => this.setAttribute("class", `${this.attrs.get("class") ?? ""} ${c}`.trim()),
		contains: (c: string) => (this.attrs.get("class") ?? "").split(" ").includes(c),
	};
	constructor(public tagName: string) {}
	setAttribute(n: string, v: string) {
		this.attrs.set(n, v);
	}
	getAttribute(n: string) {
		return this.attrs.get(n) ?? null;
	}
	getAttributeNames() {
		return [...this.attrs.keys()];
	}
	set id(v: string) {
		this.setAttribute("id", v);
	}
	get firstElementChild() {
		return this.children.find((c) => c instanceof FakeElement) ?? null;
	}
	set textContent(v: string) {
		this.children = [v];
	}
	get textContent(): string {
		return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join("");
	}
	get isConnected(): boolean {
		return this.root || (this.parent?.isConnected ?? false);
	}
	append(...cs: (FakeElement | string)[]) {
		for (const c of cs) {
			if (c instanceof FakeElement) {
				c.parent?.children.splice(c.parent.children.indexOf(c), 1);
				c.parent = this;
			}
			this.children.push(c);
		}
	}
	replaceWith(n: FakeElement) {
		const p = this.parent!;
		p.children[p.children.indexOf(this)] = n;
		n.parent = p;
		this.parent = null;
	}
	remove() {
		this.parent?.children.splice(this.parent.children.indexOf(this), 1);
		this.parent = null;
	}
	all(): FakeElement[] {
		return [this, ...this.children.flatMap((c) => (c instanceof FakeElement ? c.all() : []))];
	}
	querySelectorAll(sel: string) {
		return this.all().slice(1).filter((e) => e.classList.contains(sel.slice(1)));
	}
	querySelector(sel: string) {
		return this.querySelectorAll(sel)[0] ?? null;
	}
}

beforeAll(() => {
	Object.assign(globalThis, { document: { createElement: (tag: string) => new FakeElement(tag), hidden: false } });
});
afterAll(() => {
	delete (globalThis as { document?: unknown }).document;
});

const T0 = 1_797_000_000_000;
const DIVE: TrackData = { name: "spotify", title: "spotify · now playing", track: "Dive", artists: "Olivia Dean", playing: true, progressMs: 60_000, durationMs: 180_000, at: T0 };
const msg = (m: Record<string, unknown>) => JSON.stringify({ track: "Dive", artists: "Olivia Dean", playing: true, progress: 60_000, duration: 180_000, time: new Date(T0).toISOString(), ...m });

describe("the card's clock", () => {
	test("clock", () => {
		expect([clock(0), clock(61_999), clock(3_723_000)]).toEqual(["0:00", "1:01", "1:02:03"]);
	});
	test("position moves on while playing, stops at the end, stands still when paused", () => {
		expect(position(DIVE, T0 + 5_000)).toBe(65_000);
		expect(position(DIVE, T0 + 120_000 + END_GRACE_MS)).toBe(180_000);
		expect(position({ ...DIVE, playing: false }, T0 + 5_000)).toBe(60_000);
		expect(position({ ...DIVE, progressMs: undefined }, T0)).toBeUndefined();
	});
	test("a playing reading run past the end (and a grace) is out of date, and stays as read", () => {
		expect(outOfDate(DIVE, T0 + 120_000 + END_GRACE_MS)).toBe(false);
		expect(outOfDate(DIVE, T0 + 120_001 + END_GRACE_MS)).toBe(true);
		expect(position(DIVE, T0 + 999_000)).toBe(60_000);
		expect(outOfDate({ ...DIVE, playing: false }, T0 + 999_000)).toBe(false);
		expect(outOfDate({ ...DIVE, at: undefined }, T0 + 999_000)).toBe(false);
		expect(outOfDate({ ...DIVE, durationMs: undefined }, T0 + 999_000)).toBe(false);
	});
	test("the track card in a GET /now answer", () => {
		expect(answerTrack({ widget: { kind: "track@1", data: DIVE } })).toMatchObject({ track: "Dive" });
		expect(answerTrack({ widget: { kind: "list@1", data: DIVE } })).toBeNull();
		expect(answerTrack({ widget: { kind: "track@1", data: { track: 1 } } })).toBeNull();
		expect(answerTrack({})).toBeNull();
	});
	test("drawn as of now: the bar's share and the times", () => {
		const card = drawTrack(DIVE, T0 + 30_000) as unknown as FakeElement;
		const bar = card.querySelector(".chat-track__bar")!;
		expect(bar.getAttribute("style")).toBe("--track-at: 0.5000");
		expect(bar.getAttribute("aria-valuetext")).toBe("1:30 of 3:00");
		expect(card.querySelector(".chat-track__time")!.textContent).toBe("1:30 / 3:00");
		expect(card.querySelector(".chat-track")!.classList.contains("is-playing")).toBe(true);
		// The bar's line is drawn by chat.css; no cover, no tile.
		expect(bar.querySelector(".chat-track__line")).not.toBeNull();
		expect(card.all().some((e) => e.tagName === "img")).toBe(false);
		const art = (drawTrack({ ...DIVE, art: "https://i.scdn.co/image/a" }, T0) as unknown as FakeElement).all().find((e) => e.tagName === "img")!;
		expect([art.getAttribute("src"), art.getAttribute("alt"), art.getAttribute("width")]).toEqual(["https://i.scdn.co/image/a", "", "64"]);
		// No length, no bar.
		expect((drawTrack({ ...DIVE, durationMs: undefined }) as unknown as FakeElement).querySelector(".chat-track")).toBeNull();
	});
});

describe("feedTrack", () => {
	test("the player's message as the card's data, anchored on when it was measured", () => {
		expect(feedTrack(msg({ album: "Messy", url: "https://open.spotify.com/track/x" }), T0 + 9_000)).toEqual({ ...DIVE, album: "Messy", href: "https://open.spotify.com/track/x" });
	});
	test("no time: anchored on its arrival; paused, destroyed, cleaned, refused", () => {
		expect(feedTrack(msg({ time: undefined }), T0 + 9_000)!.at).toBe(T0 + 9_000);
		expect(feedTrack(msg({ playing: false }), T0)).toMatchObject({ playing: false, title: "spotify · last played" });
		expect(feedTrack(msg({ destroy: true }), T0)!.playing).toBe(false);
		expect(feedTrack(msg({ track: "A‮\x1b[2J B", artists: [{ name: "C" }, "D"] }), T0)).toMatchObject({ track: "A B", artists: "C, D" });
		expect(feedTrack(msg({ url: "javascript:x" }), T0)!.href).toBeUndefined();
		expect(feedTrack(msg({ track: "" }), T0)).toBeNull();
		expect(feedTrack(msg({ cover: "https://i.scdn.co/image/a" }), T0)!.art).toBe("https://i.scdn.co/image/a");
		expect(feedTrack(msg({ cover: "https://evil.com/a" }), T0)!.art).toBeUndefined();
		expect(feedTrack("not json", T0)).toBeNull();
	});
});

/** A page with one track card, a fake clock, fake timers and fake feeds. */
function setup(o: { url?: string | null; refresh?: (s: AbortSignal) => Promise<TrackData | null> } = {}) {
	let t = T0;
	const timers: { at: number; every?: number; fn: () => void; gone?: boolean }[] = [];
	const feeds: (Feed & { closed: boolean; send: (m: Record<string, unknown>) => void })[] = [];
	const ctl = new AbortController();
	let hidden = false;
	let onVis: () => void = () => {};
	const live = liveTracks({
		url: o.url === undefined ? "https://feed" : o.url,
		signal: ctl.signal,
		...(o.refresh ? { refresh: o.refresh } : {}),
		now: () => t,
		every: (fn, ms) => {
			const x = { at: t + ms, every: ms, fn };
			timers.push(x);
			return () => (x.gone = true);
		},
		after: (fn, ms) => {
			const x = { at: t + ms, fn };
			timers.push(x);
			return () => ((x as { gone?: boolean }).gone = true);
		},
		open: () => {
			const f = {
				onopen: null,
				onmessage: null,
				onerror: null,
				closed: false,
				close: () => (f.closed = true),
				send: (m: Record<string, unknown>) => f.onmessage?.({ data: msg(m) }),
			} as (typeof feeds)[number];
			feeds.push(f);
			return f;
		},
		hidden: () => hidden,
		onVisibility: (fn) => (onVis = fn),
	});
	const root = new FakeElement("div");
	root.root = true;
	/** Draws a card into a new slot, as the transcript does. */
	const draw = (d: TrackData) => {
		const slot = new FakeElement("div");
		const card = drawTrack(d, t) as unknown as FakeElement;
		card.dataset.kind = "track@1";
		slot.append(card);
		root.append(slot);
		live.watch(slot as unknown as HTMLElement, d);
		return slot;
	};
	/** Moves the clock, firing the timers due. */
	const advance = (ms: number) => {
		const end = t + ms;
		for (;;) {
			const next = timers.filter((x) => !x.gone && x.at <= end).sort((a, b) => a.at - b.at)[0];
			if (!next) break;
			t = next.at;
			if (next.every) next.at += next.every;
			else next.gone = true;
			next.fn();
		}
		t = end;
	};
	const shown = (slot: FakeElement) => {
		const card = slot.querySelector(".chat-widget")!;
		return { track: card.querySelector(".ds-figure")?.textContent ?? card.all().find((e) => e.tagName === "figcaption")?.textContent, time: card.querySelector(".chat-track__time")?.textContent, title: card.firstElementChild?.textContent, card };
	};
	return { live, draw, advance, feeds, shown, ctl, setHidden: (h: boolean) => ((hidden = h), onVis()), now: () => t };
}

describe("liveTracks", () => {
	test("the bar moves each second while playing", () => {
		const p = setup({ url: null });
		const slot = p.draw(DIVE);
		expect(p.shown(slot).time).toBe("1:00 / 3:00");
		p.advance(5_000);
		expect(p.shown(slot).time).toBe("1:05 / 3:00");
		// To the end, and a moment past it while the next song's reading comes.
		p.advance(115_000 + END_GRACE_MS);
		expect(p.shown(slot).time).toBe("3:00 / 3:00");
	});
	test("a reading that runs past the end is out of date: drawn still, as read, not full", () => {
		const p = setup({ url: null });
		const slot = p.draw(DIVE);
		p.advance(10 * 60_000);
		expect(p.shown(slot).time).toBe("1:00 / 3:00");
		expect(p.shown(slot).card.querySelector(".chat-track")!.classList.contains("is-playing")).toBe(false);
	});
	test("…and one already out of date when drawn doesn't move", () => {
		const p = setup({ url: null });
		const slot = p.draw({ ...DIVE, at: T0 - 200_000 });
		expect(p.shown(slot).time).toBe("1:00 / 3:00");
		p.advance(5_000);
		expect(p.shown(slot).time).toBe("1:00 / 3:00");
	});
	test("an out-of-date card asks for a fresh reading, and again until one comes", async () => {
		const asks: number[] = [];
		let answer: TrackData | null = null;
		const p = setup({ url: null, refresh: async () => (asks.push(1), answer) });
		const slot = p.draw({ ...DIVE, at: T0 - 200_000 });
		await Promise.resolve();
		expect(asks.length).toBe(1);
		// Nothing fresher yet: it stays as read, and asks again later.
		p.advance(REFRESH_MS - 1);
		expect(asks.length).toBe(1);
		answer = { ...DIVE, track: "Supercut", artists: "Lorde", progressMs: 2_000, at: p.now() };
		p.advance(1);
		await Promise.resolve();
		await Promise.resolve();
		expect(asks.length).toBe(2);
		expect(p.shown(slot).card.textContent).toContain("Supercut");
		p.advance(3_000);
		expect(p.shown(slot).time).toBe("0:05 / 3:00");
	});
	test("a reading that runs out while shown asks once it does", async () => {
		const asks: number[] = [];
		const p = setup({ url: null, refresh: async () => (asks.push(1), null) });
		p.draw(DIVE);
		p.advance(120_000);
		await Promise.resolve();
		expect(asks.length).toBe(0);
		p.advance(END_GRACE_MS + 1_000);
		await Promise.resolve();
		expect(asks.length).toBe(1);
	});
	test("paused: nothing moves", () => {
		const p = setup({ url: null });
		const slot = p.draw({ ...DIVE, playing: false, title: "spotify · last played" });
		p.advance(5_000);
		expect(p.shown(slot).time).toBe("1:00 / 3:00");
	});
	test("a first message that agrees changes nothing; a later one redraws the card in place", () => {
		const p = setup();
		const slot = p.draw(DIVE);
		const f = p.feeds[0]!;
		f.send({});
		p.advance(1_000);
		f.send({ track: "Man I Need", progress: 0, duration: 200_000, time: new Date(p.now()).toISOString() });
		expect(p.shown(slot).card.textContent).toContain("Man I Need");
		expect(p.shown(slot).time).toBe("0:00 / 3:20");
		f.send({ track: "Man I Need", playing: false, progress: 4_000, duration: 200_000 });
		expect(p.shown(slot).card.textContent).toContain("spotify · last played");
	});
	test("a first message that agrees but has the cover: the card takes just the cover", () => {
		const p = setup();
		const slot = p.draw(DIVE);
		p.advance(5_000);
		p.feeds[0]!.send({ cover: "https://i.scdn.co/image/a", progress: 0 });
		const img = p.shown(slot).card.all().find((e) => e.tagName === "img");
		expect(img?.getAttribute("src")).toBe("https://i.scdn.co/image/a");
		expect(p.shown(slot).time).toBe("1:05 / 3:00");
	});
	test("a first message that disagrees is held: a second message wins over it", () => {
		const p = setup();
		const slot = p.draw(DIVE);
		const f = p.feeds[0]!;
		f.send({ track: "Old Song" });
		expect(p.shown(slot).card.textContent).toContain("Dive");
		p.advance(5_000);
		f.send({ track: "Supercut", artists: "Lorde", progress: 1_000, time: new Date(p.now()).toISOString() });
		p.advance(HOLD_MS * 2);
		expect(p.shown(slot).card.textContent).toContain("Supercut");
		expect(p.shown(slot).card.textContent).not.toContain("Old Song");
	});
	test("…and with no second message it was right after all", () => {
		const p = setup();
		const slot = p.draw(DIVE);
		p.feeds[0]!.send({ track: "Supercut", artists: "Lorde" });
		p.advance(HOLD_MS - 1);
		expect(p.shown(slot).card.textContent).toContain("Dive");
		p.advance(1);
		expect(p.shown(slot).card.textContent).toContain("Supercut");
	});
	test("a reconnection's replay is held again", () => {
		const p = setup();
		const slot = p.draw(DIVE);
		const f = p.feeds[0]!;
		f.send({});
		f.onopen?.({});
		f.send({ track: "Old Song" });
		expect(p.shown(slot).card.textContent).toContain("Dive");
	});
	test("only the newest card is live: the one before freezes and its feed closes", () => {
		const p = setup();
		const first = p.draw(DIVE);
		p.advance(2_000);
		const second = p.draw({ ...DIVE, at: p.now() });
		expect(p.feeds[0]!.closed).toBe(true);
		expect(p.feeds).toHaveLength(2);
		p.advance(3_000);
		expect(p.shown(first).time).toBe("1:02 / 3:00");
		expect(p.shown(second).time).toBe("1:03 / 3:00");
		expect(p.live.current).toBe(second as unknown as HTMLElement);
	});
	test("cleared from the page, past LIVE_FOR, or the page gone: frozen, feed closed", () => {
		const p = setup();
		const slot = p.draw(DIVE);
		slot.remove();
		p.advance(1_000);
		expect(p.live.current).toBeNull();
		expect(p.feeds[0]!.closed).toBe(true);
		const q = setup();
		q.draw(DIVE);
		q.advance(LIVE_FOR + 2_000);
		expect(q.live.current).toBeNull();
		expect(q.feeds[0]!.closed).toBe(true);
		const r = setup();
		r.draw(DIVE);
		r.ctl.abort();
		expect(r.feeds[0]!.closed).toBe(true);
	});
	test("a hidden tab closes the feed and stops the bar; back in view it catches up and reopens", () => {
		const p = setup();
		const slot = p.draw(DIVE);
		p.setHidden(true);
		expect(p.feeds[0]!.closed).toBe(true);
		p.advance(20_000);
		expect(p.shown(slot).time).toBe("1:00 / 3:00");
		p.setHidden(false);
		expect(p.shown(slot).time).toBe("1:20 / 3:00");
		expect(p.feeds).toHaveLength(2);
	});
	test("a feed that keeps failing is given up", () => {
		const p = setup();
		p.draw(DIVE);
		const f = p.feeds[0]!;
		for (let i = 0; i < 3; i++) f.onerror?.({});
		expect(f.closed).toBe(true);
	});
	test("no feed URL (automation): the card still ticks, nothing opens", () => {
		const p = setup({ url: null });
		p.draw(DIVE);
		expect(p.feeds).toHaveLength(0);
	});
});
