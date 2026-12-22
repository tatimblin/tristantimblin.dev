import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { parse, type StreamOptions } from "@tristimb/spotify-stream-player/stream";
import { trackFromStream, type TrackData } from "@whois/chat-protocol/cards/track";
import { widgetCard } from "./cards/card";
import { figurePart } from "./cards/figure";
import { clock, position, trackPart } from "./cards/track";
import { LIVE_FOR, liveTracks, TIMEOUT_MS, type LiveTrack } from "./live-track";

/* Just enough of a document for a card: elements with attributes, classes,
   a dataset, children, a parent (for replaceWith and isConnected), and
   querySelector by one class or one attribute. */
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
	replaceChildren(...cs: (FakeElement | string)[]) {
		this.children = [];
		this.append(...cs);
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
		const attr = sel.match(/^\[([\w-]+)="([^"]*)"\]$/);
		return this.all()
			.slice(1)
			.filter((e) => (attr ? e.getAttribute(attr[1]!) === attr[2] : e.classList.contains(sel.slice(1))));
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
/** A stream state, as the package parses the server's message. */
const state = (m: Record<string, unknown>, now = T0) => parse(msg(m), now)!;

describe("the card's clock", () => {
	test("clock", () => {
		expect([clock(0), clock(61_999), clock(3_723_000)]).toEqual(["0:00", "1:01", "1:02:03"]);
	});
	test("position moves on while playing, stops at the end, stands still when paused", () => {
		expect(position(DIVE, T0 + 5_000)).toBe(65_000);
		expect(position(DIVE, T0 + 999_000)).toBe(180_000);
		expect(position({ ...DIVE, playing: false }, T0 + 5_000)).toBe(60_000);
		expect(position({ ...DIVE, progressMs: undefined }, T0)).toBeUndefined();
	});
	test("drawn as of now: the bar's share and the times, the part one element", () => {
		const card = trackPart(DIVE, T0 + 30_000) as unknown as FakeElement;
		expect(card.getAttribute("data-part")).toBe("track");
		const bar = card.querySelector(".chat-track__bar")!;
		expect(bar.getAttribute("style")).toBe("--track-at: 0.5000");
		expect(bar.getAttribute("aria-valuetext")).toBe("1:30 of 3:00");
		expect(card.querySelector(".chat-track__time")!.textContent).toBe("1:30 / 3:00");
		expect(card.querySelector(".chat-track")!.classList.contains("is-playing")).toBe(true);
		// The bar's line is drawn by chat.css; no cover, no tile.
		expect(bar.querySelector(".chat-track__line")).not.toBeNull();
		expect(card.all().some((e) => e.tagName === "img")).toBe(false);
		const art = (trackPart({ ...DIVE, art: "https://i.scdn.co/image/a" }, T0) as unknown as FakeElement).all().find((e) => e.tagName === "img")!;
		expect([art.getAttribute("src"), art.getAttribute("alt"), art.getAttribute("width")]).toEqual(["https://i.scdn.co/image/a", "", "54"]);
		// No length, no bar.
		expect((trackPart({ ...DIVE, durationMs: undefined }) as unknown as FakeElement).querySelector(".chat-track")).toBeNull();
	});
});

describe("trackFromStream", () => {
	test("a stream state as the card's data, anchored on when it was measured", () => {
		expect(trackFromStream(state({ album: "Messy", url: "https://open.spotify.com/track/x" }, T0 + 9_000))).toEqual({ ...DIVE, album: "Messy", href: "https://open.spotify.com/track/x" });
	});
	test("paused, destroyed, cleaned, covers, refused", () => {
		expect(trackFromStream(state({ playing: false }))).toMatchObject({ playing: false, title: "spotify · last played" });
		expect(trackFromStream(state({ destroy: true }))!.playing).toBe(false);
		expect(trackFromStream(state({ track: "A‮\x1b[2J B", artists: "C‮" }))).toMatchObject({ track: "A B", artists: "C" });
		expect(trackFromStream(state({ url: "javascript:x" }))!.href).toBeUndefined();
		expect(trackFromStream(state({ track: "" }))).toBeNull();
		expect(trackFromStream(state({ cover: "https://i.scdn.co/image/a" }))!.art).toBe("https://i.scdn.co/image/a");
		expect(trackFromStream(state({ cover: "https://evil.com/a" }))!.art).toBeUndefined();
		// No length: no position either.
		expect(trackFromStream(state({ duration: 0 }))).not.toHaveProperty("progressMs");
	});
});

/** A page with one track card, a fake clock, fake timers and fake streams. */
function setup(o: { url?: string | null } = {}) {
	let t = T0;
	const timers: { at: number; every?: number; fn: () => void; gone?: boolean }[] = [];
	const feeds: { o: StreamOptions; closed: boolean; send: (m: Record<string, unknown>) => void }[] = [];
	const ctl = new AbortController();
	let hidden = false;
	let evicted = 0;
	let onVis: () => void = () => {};
	/** Scrolls a card into or out of view. */
	const sight = new Map<unknown, (seen: boolean) => void>();
	const live = liveTracks({
		url: o.url === undefined ? "https://feed" : o.url,
		signal: ctl.signal,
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
		open: (_url, so) => {
			const f = { o: so, closed: false, send: (m: Record<string, unknown>) => !f.closed && so.onState(parse(msg(m), t)!) };
			feeds.push(f);
			return { close: () => (f.closed = true) };
		},
		hidden: () => hidden,
		onVisibility: (fn) => (onVis = fn),
		evicted: () => evicted++,
		onSight: (el, fn) => {
			sight.set(el, fn);
			return () => sight.delete(el);
		},
	});
	const root = new FakeElement("div");
	root.root = true;
	/** Draws a card into a new slot, as the transcript does: the track's
	 *  alone (its title the reading's), or after a figure (`mixed`). */
	const draw = (d: TrackData, mixed = false) => {
		const slot = new FakeElement("div");
		const card = (mixed ? widgetCard("rides + music", [...figurePart({ display: "3", unit: "rides" }), trackPart(d, t)]) : widgetCard(d.title, [trackPart(d, t)])) as unknown as FakeElement;
		card.dataset.kind = "card@1";
		slot.append(card);
		root.append(slot);
		const { title, name: _, ...part } = d;
		live.watch(slot as unknown as HTMLElement, (mixed ? part : { ...part, title }) as LiveTrack);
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
		return { time: card.querySelector(".chat-track__time")?.textContent, card };
	};
	return { live, draw, advance, feeds, shown, ctl, root, evicted: () => evicted, setHidden: (h: boolean) => ((hidden = h), onVis()), scroll: (slot: FakeElement, seen: boolean) => sight.get(slot)?.(seen), sight, now: () => t };
}

describe("liveTracks", () => {
	test("the bar moves each second while playing, and stops full at the end", () => {
		const p = setup({ url: null });
		const slot = p.draw(DIVE);
		expect(p.shown(slot).time).toBe("1:00 / 3:00");
		p.advance(5_000);
		expect(p.shown(slot).time).toBe("1:05 / 3:00");
		p.advance(10 * 60_000);
		expect(p.shown(slot).time).toBe("3:00 / 3:00");
	});
	test("paused: nothing moves", () => {
		const p = setup({ url: null });
		const slot = p.draw({ ...DIVE, playing: false, title: "spotify · last played" });
		p.advance(5_000);
		expect(p.shown(slot).time).toBe("1:00 / 3:00");
	});
	test("each state redraws the card in place: a skip, a pause, the cover", () => {
		const p = setup();
		const slot = p.draw(DIVE);
		const f = p.feeds[0]!;
		p.advance(1_000);
		f.send({ track: "Man I Need", progress: 0, duration: 200_000, cover: "https://i.scdn.co/image/a", time: new Date(p.now()).toISOString() });
		expect(p.shown(slot).card.textContent).toContain("Man I Need");
		expect(p.shown(slot).time).toBe("0:00 / 3:20");
		expect(p.shown(slot).card.all().find((e) => e.tagName === "img")?.getAttribute("src")).toBe("https://i.scdn.co/image/a");
		p.advance(2_000);
		expect(p.shown(slot).time).toBe("0:02 / 3:20");
		f.send({ track: "Man I Need", playing: false, progress: 4_000, duration: 200_000 });
		expect(p.shown(slot).card.textContent).toContain("spotify · last played");
	});
	test("in a card with other parts, only the track part redraws: the title and the rest stay", () => {
		const p = setup();
		const slot = p.draw(DIVE, true);
		const card = p.shown(slot).card;
		const figure = card.querySelector(".ds-figure");
		expect(figure).not.toBeNull();
		p.feeds[0]!.send({ track: "Man I Need", playing: false, progress: 4_000, duration: 200_000 });
		expect(p.shown(slot).card).toBe(card);
		expect(card.textContent).toContain("Man I Need");
		expect(card.querySelector(".chat-widget__title")!.textContent).toBe("rides + music");
		expect(card.querySelector(".ds-figure")).toBe(figure);
		expect(card.querySelectorAll('[data-part="track"]')).toHaveLength(1);
	});
	test("the history line stays while the same track plays, and goes with a skip", () => {
		const p = setup();
		const slot = p.draw({ ...DIVE, history: { plays: 42, firstHeard: "2021-03-04" } });
		expect(p.shown(slot).card.textContent).toContain("42nd play · first heard Mar 2021");
		const f = p.feeds[0]!;
		f.send({ progress: 70_000, time: new Date(p.now()).toISOString() });
		expect(p.shown(slot).card.textContent).toContain("42nd play");
		f.send({ track: "Man I Need", progress: 0, duration: 200_000, time: new Date(p.now()).toISOString() });
		expect(p.shown(slot).card.textContent).not.toContain("42nd play");
	});
	test("a stream that never answers in time takes the card out of the chat", () => {
		const p = setup();
		const slot = p.draw(DIVE);
		const f = p.feeds[0]!;
		expect(f.o.timeoutMs).toBe(TIMEOUT_MS);
		f.o.onTimeout!();
		expect(slot.isConnected).toBe(false);
		expect(p.root.children).toHaveLength(0);
		expect(p.evicted()).toBe(1);
		expect(p.live.current).toBeNull();
		expect(p.live.failed()).toBe(true);
		// Asked again: it tries the stream again.
		p.draw(DIVE);
		expect(p.live.failed()).toBe(false);
		expect(p.feeds).toHaveLength(2);
	});
	test("…but once it has answered, a later connection has no timeout", () => {
		const p = setup();
		const slot = p.draw(DIVE);
		p.feeds[0]!.send({});
		p.setHidden(true);
		p.setHidden(false);
		expect(p.feeds).toHaveLength(2);
		expect(p.feeds[1]!.o.timeoutMs).toBeUndefined();
		expect(slot.isConnected).toBe(true);
	});
	test("only the newest card is live, on the same stream; the one before freezes", () => {
		const p = setup();
		const first = p.draw(DIVE);
		p.advance(2_000);
		const second = p.draw({ ...DIVE, at: p.now() });
		expect(p.feeds).toHaveLength(1);
		p.advance(3_000);
		expect(p.shown(first).time).toBe("1:02 / 3:00");
		expect(p.shown(second).time).toBe("1:03 / 3:00");
		p.feeds[0]!.send({ track: "Man I Need" });
		expect(p.shown(first).card.textContent).not.toContain("Man I Need");
		expect(p.shown(second).card.textContent).toContain("Man I Need");
		expect(p.live.current).toBe(second as unknown as HTMLElement);
	});
	test("a card drawn while the stream is open takes its newest reading", () => {
		const p = setup();
		p.live.hold(60_000);
		p.feeds[0]!.send({ track: "Man I Need" });
		expect(p.live.latest()).toMatchObject({ track: "Man I Need", playing: true });
		const slot = p.draw(DIVE);
		expect(p.shown(slot).card.textContent).toContain("Man I Need");
	});
	test("held for moments.ts: open while held, closed when let go or past it", () => {
		const p = setup();
		p.live.hold(60_000);
		expect(p.feeds).toHaveLength(1);
		p.advance(59_000);
		expect(p.feeds[0]!.closed).toBe(false);
		p.advance(2_000);
		expect(p.feeds[0]!.closed).toBe(true);
		p.live.hold(60_000);
		p.live.hold(0);
		expect(p.feeds[1]!.closed).toBe(true);
	});
	test("a live card keeps it open after moments.ts lets go", () => {
		const p = setup();
		p.live.hold(60_000);
		p.draw(DIVE);
		p.live.hold(0);
		expect(p.feeds).toHaveLength(1);
		expect(p.feeds[0]!.closed).toBe(false);
	});
	test("cleared, removed, past LIVE_FOR or the page gone: frozen, and the stream closes at once", () => {
		const p = setup();
		p.draw(DIVE);
		p.live.drop();
		expect(p.live.current).toBeNull();
		expect(p.feeds[0]!.closed).toBe(true);
		const q = setup();
		const slot = q.draw(DIVE);
		slot.remove();
		q.advance(1_000);
		expect(q.live.current).toBeNull();
		expect(q.feeds[0]!.closed).toBe(true);
		const r = setup();
		r.draw(DIVE);
		r.advance(LIVE_FOR + 1_000);
		expect(r.live.current).toBeNull();
		expect(r.feeds[0]!.closed).toBe(true);
		const u = setup();
		u.draw(DIVE);
		u.ctl.abort();
		expect(u.feeds[0]!.closed).toBe(true);
	});
	test("…unless moments.ts is still waiting on it", () => {
		const p = setup();
		p.live.hold(60_000);
		p.draw(DIVE);
		p.live.drop();
		expect(p.feeds[0]!.closed).toBe(false);
	});
	test("a hidden tab closes the stream and stops the bar; back in view it catches up and reopens", () => {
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
	test("a card scrolled out of view closes the stream and stops the bar; back in view it catches up and reopens", () => {
		const p = setup();
		const slot = p.draw(DIVE);
		p.scroll(slot, false);
		expect(p.feeds[0]!.closed).toBe(true);
		p.advance(20_000);
		expect(p.shown(slot).time).toBe("1:00 / 3:00");
		p.scroll(slot, true);
		expect(p.shown(slot).time).toBe("1:20 / 3:00");
		expect(p.feeds).toHaveLength(2);
		// A frozen card is no longer watched.
		p.live.drop();
		expect(p.sight.size).toBe(0);
	});
	test("…but stays open while moments.ts is waiting", () => {
		const p = setup();
		p.live.hold(60_000);
		const slot = p.draw(DIVE);
		p.scroll(slot, false);
		expect(p.feeds[0]!.closed).toBe(false);
	});
	test("no stream URL (automation): the card still ticks, nothing opens", () => {
		const p = setup({ url: null });
		p.draw(DIVE);
		expect(p.feeds).toHaveLength(0);
	});
});
