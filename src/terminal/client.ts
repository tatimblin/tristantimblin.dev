// The terminal page (src/pages/chat.astro): one xterm.js terminal that
// draws the core's events. Text is typed into the terminal; a widget gets
// blank rows, and a decoration pins real DOM over exactly those rows, so the
// terminal seems to stop, show the widget, and carry on.
//
// Answers come from the /ask Worker when PUBLIC_ASK_URL is set. Without it,
// or when the Worker can't be reached, the same core runs in the page, which
// answers the suggested questions and says typed ones need the AI.

import "@xterm/xterm/css/xterm.css";
import { Terminal, type IMarker } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { REGISTRY } from "../../worker/src/capabilities";
import { ask, MAX_QUESTION, opening } from "../../worker/src/core/ask";
import { blocks } from "../../worker/src/core/blocks";
import { decodeEvents, type Action, type AskEvent, type HeadingEvent, type SuggestEvent } from "../../worker/src/core/events";
import { cleanEvent, cleanLine } from "../../worker/src/core/sanitize";
import { localSources } from "./local";
import { ACCENT, DIM, INDENT, RESET, safeHref, toolLine, widgetRows, widgetView, wrapText, type BoxView } from "./render";

const ASK_URL = (import.meta.env.PUBLIC_ASK_URL as string | undefined)?.replace(/\/$/, "") || "";
/** The drawings capabilities stick on widgets, in public/stickers. */
const STICKERS = REGISTRY.stickers;
const PROMPT = `${ACCENT}you${RESET}${DIM}@tristan${RESET} ~ $ `;
/** How long the page waits for the Worker before giving up on an answer. */
const ASK_TIMEOUT_MS = 30_000;

/** Any CSS colour as #rrggbb (xterm wants plain hex or rgb), or the fallback. */
function cssColor(name: string, fallback: string): string {
	const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
	if (!raw) return fallback;
	const c = document.createElement("canvas").getContext("2d");
	if (!c) return fallback;
	c.fillStyle = fallback;
	c.fillStyle = raw;
	c.fillRect(0, 0, 1, 1);
	const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
	return `#${[r, g, b].map((n) => n!.toString(16).padStart(2, "0")).join("")}`;
}

const theme = () => {
	const bg = cssColor("--background", "#ffffff");
	const fg = cssColor("--text-primary", "#111111");
	const link = cssColor("--link-color", "#2952cc");
	return {
		background: bg,
		foreground: fg,
		cursor: fg,
		cursorAccent: bg,
		selectionBackground: link + "40",
		blue: link,
		brightBlue: link,
		brightBlack: cssColor("--text-secondary", "#666666"),
	};
};

/** Builds a bare widget's DOM. Text only, never HTML: titles come from data. */
function widgetElement(w: BoxView): HTMLElement {
	const el = (tag: string, cls: string, text?: string) => {
		const n = document.createElement(tag);
		n.className = cls;
		if (text !== undefined) n.textContent = text;
		return n;
	};
	const box = el("div", `tw-box tw-${w.name}`);
	box.append(el("div", "tw-title", w.title));
	const href = safeHref(w.href);
	// A list has no headline, only its rows.
	if (w.value !== undefined && href) {
		const a = el("a", "tw-value", w.value) as HTMLAnchorElement;
		a.href = href;
		a.target = "_blank";
		a.rel = "noopener noreferrer";
		box.append(a);
	} else if (w.value !== undefined) box.append(el("div", "tw-value", w.value));
	if (w.caption) box.append(el("div", "tw-caption", w.caption));
	if (w.items?.length) {
		const ul = el("ul", "tw-items");
		for (const it of w.items) {
			const li = el("li", "");
			li.append(el("span", "tw-label", it.label), el("span", "tw-item-value", it.value));
			ul.append(li);
		}
		box.append(ul);
	}
	return box;
}

/** Builds a heading's DOM: large text, each run with an action a phrase
 *  with a dotted underline. Text only, never HTML. An `ask` phrase is a span
 *  with the button role rather than a <button>, so a long one can wrap
 *  across lines like the words round it; an `open` phrase is a link. */
function headingElement(h: HeadingEvent, act: (a: Action) => void): HTMLElement {
	const p = document.createElement("p");
	p.className = "th";
	for (const run of h.runs) {
		const action = run.action;
		const href = action?.type === "open" ? safeHref(action.href) : undefined;
		if (!action || (action.type === "open" && !href)) {
			p.append(run.text);
			continue;
		}
		if (href) {
			const a = document.createElement("a");
			a.className = "th-link";
			a.textContent = run.text;
			a.href = href;
			a.target = "_blank";
			a.rel = "noopener noreferrer";
			p.append(a);
			continue;
		}
		const link = document.createElement("span");
		link.className = "th-link";
		link.textContent = run.text;
		link.setAttribute("role", "button");
		link.tabIndex = 0;
		if (action.type === "ask") link.title = action.prompt;
		link.addEventListener("click", () => act(action));
		link.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" && e.key !== " ") return;
			e.preventDefault();
			act(action);
		});
		p.append(link);
	}
	return p;
}

/** Draws the terminal into root, with its suggestions in suggestBar. Returns
 *  a function that tears it all down, for when the page is swapped away. */
export async function start(root: HTMLElement, suggestBar: HTMLElement): Promise<() => void> {
	let stopped = false;
	const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
	const wait = (ms: number) => new Promise((r) => setTimeout(r, reduceMotion ? 0 : ms));
	const fontSize = innerWidth < 560 ? 12.5 : 14;
	const fontFamily = getComputedStyle(document.documentElement).getPropertyValue("--font-code").trim() || "monospace";
	try {
		await Promise.race([document.fonts.load(`${fontSize}px "Roboto Mono"`), wait(1500)]);
	} catch {
		// draw with the fallback face
	}

	const term = new Terminal({
		fontFamily,
		fontSize,
		lineHeight: 1.3,
		cursorBlink: true,
		scrollback: 2000,
		allowProposedApi: true,
		screenReaderMode: true,
		theme: theme(),
	});
	const fit = new FitAddon();
	term.loadAddon(fit);
	term.open(root);
	const screen = term.element!.querySelector<HTMLElement>(".xterm-screen")!;
	// Body text is indented by INDENT cells (wrapText, toolLine); headings and
	// widgets read --term-indent so their left edges line up with it.
	const fitAndIndent = () => {
		fit.fit();
		const cell = screen.clientWidth / term.cols;
		if (cell > 0) root.style.setProperty("--term-indent", `${cell * INDENT}px`);
	};
	fitAndIndent();
	const resize = new ResizeObserver(() => {
		try {
			fitAndIndent();
		} catch {
			// mid-teardown
		}
	});
	resize.observe(root);
	// Follow the site's light/dark toggle.
	const themeWatch = new MutationObserver(() => (term.options.theme = theme()));
	themeWatch.observe(document.documentElement, {
		attributes: true,
		attributeFilter: ["data-theme"],
	});
	const out = (s: string) => new Promise<void>((r) => (stopped ? r() : term.write(s, r)));
	const abort = new AbortController();
	const stop = () => {
		if (stopped) return;
		stopped = true;
		abort.abort();
		resize.disconnect();
		themeWatch.disconnect();
		term.dispose();
		suggestBar.replaceChildren();
	};

	const typeLines = async (lines: string[]) => {
		for (const line of lines) {
			for (const part of line.split(/(\s+)/)) {
				await out(part);
				if (part.trim()) await wait(12);
			}
			await out("\r\n");
		}
	};

	// A block (a widget or a heading): blank rows, then a decoration over
	// them holding the DOM, so the terminal seems to stop, show it, and
	// carry on.
	const cellHeight = () => screen.clientHeight / term.rows;
	const pin = async (rows: number, cls: string, content: HTMLElement) => {
		const marker: IMarker = term.registerMarker(0);
		await out("\r\n".repeat(rows));
		const deco = term.registerDecoration({ marker, x: 0, width: term.cols, height: rows, layer: "top" });
		if (!deco) return;
		drawn = true;
		deco.onRender((el) => {
			if (!el.dataset.ready) {
				el.dataset.ready = "1";
				el.classList.add(cls);
				el.append(content);
			}
			// A sticker hangs over the box's edge, so its decoration can't clip.
			// It may land before the content is attached, so check every render.
			el.classList.toggle("has-sticker", content.querySelector(".tw-sticker") !== null);
			// xterm hides a decoration once its first row scrolls off; keep it
			// drawn, and sized, while any of its rows can be seen.
			const cell = cellHeight();
			const top = marker.line - term.buffer.active.viewportY;
			el.style.width = `${screen.clientWidth}px`;
			el.style.height = `${rows * cell}px`;
			if (top > -rows && top < term.rows) {
				el.style.display = "block";
				el.style.top = `${top * cell}px`;
			} else el.style.display = "none";
		});
	};
	// The answer's boxes by widget id, for a sticker to land on and for a
	// repeated id to replace. Ids are per stream, so `answer` clears it.
	const boxes = new Map<string, HTMLElement>();
	const drawBox = (id: string, d: BoxView) => {
		const box = widgetElement(d);
		const old = boxes.get(id);
		boxes.set(id, box);
		if (!old) return pin(widgetRows(d), "tw", box);
		// Drawn already: swap the box in its rows, keeping its sticker.
		const sticker = old.querySelector(".tw-sticker");
		if (sticker) box.append(sticker);
		old.replaceWith(box);
	};
	// A sticker: one of Tristan's drawings slapped on the corner of the widget
	// it targets, a little crooked, as if stuck there by hand.
	const drawSticker = (name: string, target: string) => {
		const box = boxes.get(target);
		if (!box || !STICKERS.has(name)) return;
		const img = document.createElement("img");
		img.className = "tw-sticker";
		img.src = `/stickers/${name}.svg`;
		img.alt = "";
		img.style.setProperty("--tilt", `${(Math.random() * 16 - 8).toFixed(1)}deg`);
		box.append(img);
		// Already drawn: lift the clip now. Not yet: pin()'s onRender will.
		box.closest(".xterm-decoration")?.classList.add("has-sticker");
	};
	// A heading takes as many rows as its text needs at the terminal's width,
	// measured off screen first, plus one of air.
	const drawHeading = async (h: HeadingEvent) => {
		const content = headingElement(h, act);
		const probe = document.createElement("div");
		probe.className = "th-wrap";
		probe.style.cssText = `position:absolute;visibility:hidden;left:0;top:0;width:${screen.clientWidth}px`;
		probe.append(content);
		root.append(probe);
		const height = probe.getBoundingClientRect().height;
		probe.remove();
		await pin(Math.max(2, Math.ceil(height / cellHeight()) + 1), "th-wrap", content);
	};

	// Each suggestion button's action.
	const suggested = new WeakMap<HTMLButtonElement, Action>();
	const setSuggestions = (s: SuggestEvent) => {
		suggestBar.replaceChildren(
			...s.items.map((item) => {
				const b = document.createElement("button");
				b.type = "button";
				b.textContent = item.label;
				suggested.set(b, item.action);
				return b;
			}),
		);
	};

	/** Does what a heading phrase or a suggestion says: asks its question,
	 *  or opens its link. */
	function act(a: Action) {
		if (a.type === "ask") return void run(a.prompt);
		const href = safeHref(a.href);
		if (href) window.open(href, "_blank", "noopener,noreferrer");
	}

	// Text here is clean already (see `draw`); the only escapes added are
	// this page's own.
	const typeText = (text: string, dim = false) => typeLines(wrapText(dim ? `${DIM}${text}${RESET}` : text, term.cols));

	// What this answer has drawn, by id (protocol v2: a repeated id updates).
	let view = blocks();
	// Whether the answer being drawn has put anything on screen yet.
	let drawn = false;
	const draw = async (event: AskEvent) => {
		if (stopped) return;
		// Every string cleaned (core/sanitize.ts) before anything is drawn:
		// the Worker's events were cleaned there and again as they were
		// parsed, and this covers the page's own core too. After this, the
		// only escapes on screen are the ones this page adds (dim, accent).
		const change = view.apply(cleanEvent(event));
		if (change.op === "skip") return;
		if (change.op === "append") {
			// A paragraph's next words. xterm can't reflow what's typed, so
			// they go on as lines of their own; the DOM transcript joins them.
			drawn = true;
			return typeText(change.delta);
		}
		const e = change.event;
		const again = change.op === "replace";
		if (e.type !== "start" && e.type !== "suggest" && e.type !== "done") drawn = true;
		switch (e.type) {
			case "tool":
				// Its line is drawn once; running → done changes nothing here.
				if (again) return;
				return out(toolLine(e) + "\r\n");
			case "text":
				return typeText(e.delta);
			case "widget": {
				const v = widgetView(e);
				if (!v) return;
				if ("box" in v) return drawBox(e.id, v.box);
				if (again && boxes.has(e.id)) return;
				return typeText(v.text, v.dim);
			}
			case "heading":
				// Already pinned at its size: a new version isn't drawn.
				if (again) return;
				return drawHeading(e);
			case "suggest":
				return setSuggestions(e);
			case "limit":
				return typeText(e.text);
			case "error":
				return typeText(e.text, true);
			case "doodle":
				if (again) return;
				return drawSticker(e.sticker, e.target);
			default:
				return;
		}
	};

	const remote = async function* (path: string, q?: string): AsyncGenerator<AskEvent> {
		const url = `${ASK_URL}${path}${q === undefined ? "" : `?q=${encodeURIComponent(q)}`}`;
		const timeout = AbortSignal.timeout(ASK_TIMEOUT_MS);
		// AbortSignal.any is newer than the rest; without it, only the timeout.
		const signal = "any" in AbortSignal ? AbortSignal.any([abort.signal, timeout]) : timeout;
		const res = await fetch(url, { signal });
		if (!res.ok || !res.body) throw new Error(`ask ${res.status}`);
		yield* decodeEvents(res.body);
	};

	/** Draws one answer, from the Worker if set, else from the page's own
	 *  core. If the Worker fails before drawing anything, the page answers
	 *  instead; if it fails partway, the answer is left as it is with a note,
	 *  so the visitor never sees two answers to one question. */
	const answer = async (q: string | null) => {
		const local = () => (q === null ? opening() : ask(q, localSources));
		const fresh = () => {
			view = blocks();
			boxes.clear();
		};
		drawn = false;
		fresh();
		if (ASK_URL) {
			try {
				for await (const e of remote(q === null ? "/opening" : "/ask", q ?? undefined)) await draw(e);
				return;
			} catch {
				if (stopped) return;
				if (drawn) {
					await out(`\r\n  ${DIM}(the answer broke off)${RESET}\r\n`);
					return;
				}
				await out(`  ${DIM}(the /ask Worker didn't answer, so this page answered on its own)${RESET}\r\n`);
			}
			fresh();
		}
		try {
			for await (const e of local()) await draw(e);
		} catch {
			await out(`  ${DIM}(something went wrong drawing that answer)${RESET}\r\n`);
		}
	};

	let busy = true;
	let input = "";
	const prompt = async () => {
		await out("\r\n" + PROMPT);
		busy = false;
	};
	// The prompt always comes back, whatever happened to the answer.
	const submit = async (q: string) => {
		busy = true;
		try {
			await out("\r\n");
			q = q.trim();
			if (q) await answer(q);
		} finally {
			if (!stopped) await prompt();
		}
	};
	/** Types a question into the prompt, as if the visitor had, and asks it. */
	const run = async (q: string) => {
		if (busy) return;
		busy = true;
		try {
			await out("\x1b[2K\r" + PROMPT);
			for (const ch of q) {
				await out(ch);
				await wait(16);
			}
		} finally {
			input = "";
			await submit(q);
		}
	};

	term.onData((data) => {
		if (busy) return;
		for (const ch of data) {
			if (ch === "\r") {
				const q = input;
				input = "";
				void submit(q);
				return;
			}
			if (ch === "\x7f") {
				if (input) {
					input = input.slice(0, -1);
					term.write("\b \b");
				}
				continue;
			}
			// Printable only: no C1 or bidi controls echoed back either (a
			// joiner alone is kept, for an emoji typed as a sequence).
			if (ch >= " " && (cleanLine(ch) === ch || ch === "\u200d") && input.length < MAX_QUESTION) {
				input += ch;
				term.write(ch);
			}
		}
	});
	suggestBar.addEventListener(
		"click",
		(e) => {
			const b = (e.target as HTMLElement).closest("button");
			const action = b && suggested.get(b);
			if (action) act(action);
		},
		{ signal: abort.signal },
	);

	// The opening: a typed command, then what the core says first.
	await out(`${DIM}$${RESET} `);
	for (const ch of "whoami") {
		await out(ch);
		await wait(40);
	}
	await out("\r\n\r\n");
	try {
		await answer(null);
	} finally {
		if (!stopped) await prompt();
	}
	if (!stopped && innerWidth >= 560) term.focus();
	return stop;
}
