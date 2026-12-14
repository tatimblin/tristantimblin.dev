import { afterAll, beforeEach, expect, test } from "bun:test";
import { MAX_QUESTION } from "@whois/chat-protocol/events";
import { isClear } from "./client";
import { promptLine } from "./input";

/* Just enough of a document for the prompt line: elements with attributes,
   classes, text, siblings placed before or after, and listeners that a test
   fires by hand. */
type Listener = (e: Record<string, unknown>) => void;
class FakeElement {
	attrs = new Map<string, string>();
	classes = new Set<string>();
	children: (FakeElement | string)[] = [];
	listeners = new Map<string, Listener[]>();
	placed: FakeElement[] = [];
	hidden = false;
	value = "";
	maxLength = -1;
	readOnly = false;
	type = "";
	focused = 0;
	classList = {
		toggle: (c: string, on: boolean) => (on ? this.classes.add(c) : this.classes.delete(c)),
		contains: (c: string) => this.classes.has(c),
	};
	setAttribute(n: string, v: string) {
		this.attrs.set(n, v);
	}
	getAttribute(n: string) {
		return this.attrs.get(n) ?? null;
	}
	removeAttribute(n: string) {
		this.attrs.delete(n);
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
	append(...cs: (FakeElement | string)[]) {
		this.children.push(...cs);
	}
	before(n: FakeElement) {
		this.placed.push(n);
	}
	after(n: FakeElement) {
		this.placed.push(n);
	}
	remove() {}
	focus() {
		this.focused++;
	}
	setSelectionRange() {}
	addEventListener(type: string, fn: Listener) {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
	}
	/** Fires `type` and returns whether a listener called preventDefault(). */
	fire(type: string, init: Record<string, unknown> = {}) {
		let prevented = false;
		for (const fn of this.listeners.get(type) ?? []) fn({ ...init, isComposing: false, preventDefault: () => (prevented = true) });
		return prevented;
	}
}

let form: FakeElement;
let input: FakeElement;
let asked: string[];
let line: ReturnType<typeof promptLine>;

beforeEach(() => {
	Object.assign(globalThis, { document: { createElement: () => new FakeElement() } });
	form = new FakeElement();
	input = new FakeElement();
	input.id = "chat-q";
	asked = [];
	line = promptLine(form as unknown as HTMLFormElement, input as unknown as HTMLInputElement, (q) => asked.push(q), new AbortController().signal);
});
// Other files' code (prism) checks for a document: leave none behind.
afterAll(() => {
	delete (globalThis as { document?: unknown }).document;
});

/** Types `q` and presses Enter. */
const enter = (q: string) => {
	input.value = q;
	form.fire("submit");
};
const key = (k: string) => input.fire("keydown", { key: k });
/** The "next" line: the queued question, over the prompt line. */
const nextLine = () => form.placed[0]!;

test("Enter asks the question, cleaned and trimmed, and clears the line", () => {
	enter("  how far have you biked?\u0007 ");
	expect(asked).toEqual(["how far have you biked?"]);
	expect(input.value).toBe("");
	enter("   ");
	expect(asked).toHaveLength(1);
	expect(input.maxLength).toBe(MAX_QUESTION);
});

test("↑ and ↓ walk the questions asked, back to what was being typed", () => {
	enter("one");
	enter("two");
	input.value = "dra";
	expect(key("ArrowUp")).toBe(true);
	expect(input.value).toBe("two");
	key("ArrowUp");
	expect(input.value).toBe("one");
	key("ArrowDown");
	key("ArrowDown");
	expect(input.value).toBe("dra");
});

test("while an answer runs, Enter queues the question; the answer's end takes it", () => {
	line.state("running");
	expect(form.classList.contains("is-running")).toBe(true);
	enter("first");
	enter("second");
	expect(asked).toEqual([]);
	expect(nextLine().hidden).toBe(false);
	expect(nextLine().textContent).toContain("second");
	expect(input.getAttribute("aria-describedby")).toBe("chat-q-queued");
	expect(line.takeQueued()).toBe("second");
	expect(line.takeQueued()).toBeNull();
	expect(nextLine().hidden).toBe(true);
	expect(input.getAttribute("aria-describedby")).toBeNull();
	// It went into the history as it was asked.
	line.state("idle");
	key("ArrowUp");
	expect(input.value).toBe("second");
});

test("Escape, or Backspace on an empty line, drops the queued question", () => {
	line.state("running");
	enter("later");
	expect(key("Escape")).toBe(true);
	expect(line.takeQueued()).toBeNull();
	enter("later");
	input.value = "x";
	expect(key("Backspace")).toBe(false);
	input.value = "";
	expect(key("Backspace")).toBe(true);
	expect(line.takeQueued()).toBeNull();
});

test("while a suggestion is typed in, the line is read-only and Enter does nothing", async () => {
	line.state("typing");
	expect(input.readOnly).toBe(true);
	// Enter pressed mid-typing.
	await line.type("hi", async () => void form.fire("submit"), 16);
	expect(asked).toEqual([]);
	expect(input.value).toBe("hi");
	line.state("idle");
	expect(input.readOnly).toBe(false);
	expect(form.classList.contains("is-busy")).toBe(false);
});

test("a question at the limit says so under the line", () => {
	const limit = form.placed[1]!;
	input.value = "x".repeat(MAX_QUESTION);
	input.fire("input");
	expect(limit.textContent).toBe(`questions stop at ${MAX_QUESTION} characters`);
	input.value = "x";
	input.fire("input");
	expect(limit.textContent).toBe("");
});

test("`clear` is the clear command, however it's typed", () => {
	expect(isClear("clear")).toBe(true);
	expect(isClear("  CLEAR ")).toBe(true);
	expect(isClear("clear the screen")).toBe(false);
});
