import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { CARDS } from "@whois/chat-protocol/cards";
import { FIXTURES } from "@whois/chat-protocol/cards/fixtures";
import type { WidgetEvent } from "@whois/chat-protocol/events";
import { renderWidget, STYLED } from "./index";

/* Just enough of a document for the DS twins (h.ts): elements with
   attributes, a dataset, a classList and children, and text as strings. */
class FakeElement {
	attrs = new Map<string, string>();
	dataset: Record<string, string> = {};
	children: (FakeElement | string)[] = [];
	classList = { add: (c: string) => this.setAttribute("class", `${this.attrs.get("class") ?? ""} ${c}`.trim()) };
	constructor(public tagName: string) {}
	setAttribute(n: string, v: string) {
		this.attrs.set(n, v);
	}
	getAttribute(n: string) {
		return this.attrs.get(n) ?? null;
	}
	set className(v: string) {
		this.setAttribute("class", v);
	}
	get id() {
		return this.attrs.get("id") ?? "";
	}
	set id(v: string) {
		this.setAttribute("id", v);
	}
	set textContent(v: string) {
		this.children = [v];
	}
	get textContent(): string {
		return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join("");
	}
	get firstElementChild() {
		return this.children.find((c) => c instanceof FakeElement) ?? null;
	}
	append(...cs: (FakeElement | string)[]) {
		this.children.push(...cs);
	}
	/** Every element under this one, itself first. */
	all(): FakeElement[] {
		return [this, ...this.children.flatMap((c) => (c instanceof FakeElement ? c.all() : []))];
	}
}

beforeAll(() => {
	Object.assign(globalThis, { document: { createElement: (tag: string) => new FakeElement(tag) } });
});
// Other files' code (prism) checks for a document: leave none behind.
afterAll(() => {
	delete (globalThis as { document?: unknown }).document;
});

const fixtures: Record<string, { full: unknown; minimal: unknown }> = FIXTURES;
const event = (key: string, data: unknown): WidgetEvent => {
	const [kind, v] = key.split("@");
	return { type: "widget", id: "w1", kind: kind!, v: Number(v), status: "ready", data, text: CARDS.get(key)!.text(data as never) };
};

test("every styled kind is a kind in CARDS", () => {
	for (const key of STYLED.keys()) expect(CARDS.has(key), key).toBe(true);
});

for (const key of CARDS.keys())
	describe(key, () => {
		for (const which of ["full", "minimal"] as const)
			test(`${which} fixture renders as ${STYLED.has(key) ? "its styled card" : "a skeleton"}, with the DOM contract`, () => {
				const data = fixtures[key]![which] as { name?: string };
				const slot = renderWidget(event(key, data)) as unknown as FakeElement;
				const card = slot.firstElementChild as FakeElement;
				expect(slot.getAttribute("class")).toBe("chat-slot");
				expect(card.tagName).toBe("figure");
				expect(card.dataset.kind).toBe(key);
				expect(card.dataset.name).toBe(data.name as string);
				// Styled or a skeleton, never both.
				const skeleton = (card.getAttribute("class") ?? "").split(" ").includes("chat-skeleton");
				expect(skeleton).toBe(!STYLED.has(key));
			});
	});

test("a skeleton draws its kind's declared media, sized by its ratio, named by its alt field, and none without it", () => {
	const film = FIXTURES["film@1"];
	const img = (data: unknown) => (renderWidget(event("film@1", data)) as unknown as FakeElement).all().find((e) => e.tagName === "img");
	const poster = img(film.full)!;
	expect(poster.getAttribute("src")).toBe(film.full.poster);
	expect([poster.getAttribute("width"), poster.getAttribute("height")]).toEqual(["128", "192"]);
	expect(poster.getAttribute("alt")).toBe(film.full.film);
	expect(img(film.minimal)).toBeUndefined();
});

test("a kind the client doesn't know, or data that doesn't fit, is the widget's text", () => {
	for (const w of [event("stat@1", { title: "no value" }), { ...event("stat@1", FIXTURES["stat@1"].full), kind: "nope" }]) {
		const p = renderWidget(w) as unknown as FakeElement;
		expect(p.tagName).toBe("p");
		expect(p.textContent).toBe(w.text);
	}
});
