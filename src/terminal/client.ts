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
import { ask, MAX_QUESTION, opening } from "../../worker/src/core/ask";
import { decodeEvents, type AskEvent, type HeadingEvent, type WidgetEvent } from "../../worker/src/core/events";
import { localSources } from "./local";
import { ACCENT, DIM, INDENT, RESET, safeHref, toolLine, widgetRows, wrapText } from "./render";

const ASK_URL = (import.meta.env.PUBLIC_ASK_URL as string | undefined)?.replace(/\/$/, "") || "";
/** The drawings there are stickers for, in public/stickers. */
const STICKERS = new Set(["wheel"]);
const PROMPT = `${ACCENT}you${RESET}${DIM}@tristan${RESET} ~ $ `;
/** How long the page waits for the Worker before giving up on an answer. */
const ASK_TIMEOUT_MS = 30_000;
/** Control characters, escapes included, so text from the Worker can't
 *  move the cursor or restyle the terminal. */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f\x9b]/g;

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
function widgetElement(w: WidgetEvent): HTMLElement {
	const el = (tag: string, cls: string, text?: string) => {
		const n = document.createElement(tag);
		n.className = cls;
		if (text !== undefined) n.textContent = text;
		return n;
	};
	const box = el("div", `tw-box tw-${w.widget}`);
	box.append(el("div", "tw-title", w.title));
	const href = safeHref(w.href);
	if (href) {
		const a = el("a", "tw-value", w.value) as HTMLAnchorElement;
		a.href = href;
		a.target = "_blank";
		a.rel = "noopener noreferrer";
		box.append(a);
	} else box.append(el("div", "tw-value", w.value));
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

/** Builds a heading's DOM: large text, each link a phrase with a dotted
 *  underline that asks its question when clicked. Text only, never HTML. A
 *  phrase is a span with the button role rather than a <button>, so a long
 *  one can wrap across lines like the words round it. */
function headingElement(h: HeadingEvent, onAsk: (q: string) => void): HTMLElement {
	const p = document.createElement("p");
	p.className = "th";
	for (const part of h.parts) {
		if (typeof part === "string") {
			p.append(part);
			continue;
		}
		const link = document.createElement("span");
		link.className = "th-link";
		link.textContent = part.text;
		link.setAttribute("role", "button");
		link.tabIndex = 0;
		link.title = part.ask;
		link.addEventListener("click", () => onAsk(part.ask));
		link.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" && e.key !== " ") return;
			e.preventDefault();
			onAsk(part.ask);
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
	// The last widget drawn, for a sticker to land on.
	let lastBox: HTMLElement | null = null;
	const drawWidget = (w: WidgetEvent) => {
		const box = widgetElement(w);
		lastBox = box;
		return pin(widgetRows(w), "tw", box);
	};
	// A sticker: one of Tristan's drawings slapped on the corner of the widget
	// just drawn, a little crooked, as if stuck there by hand.
	const drawSticker = (name: string) => {
		const box = lastBox;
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
		const content = headingElement(h, (q) => void run(q));
		const probe = document.createElement("div");
		probe.className = "th-wrap";
		probe.style.cssText = `position:absolute;visibility:hidden;left:0;top:0;width:${screen.clientWidth}px`;
		probe.append(content);
		root.append(probe);
		const height = probe.getBoundingClientRect().height;
		probe.remove();
		await pin(Math.max(2, Math.ceil(height / cellHeight()) + 1), "th-wrap", content);
	};

	const setSuggestions = (questions: string[]) => {
		suggestBar.replaceChildren(
			...questions.map((q) => {
				const b = document.createElement("button");
				b.type = "button";
				b.textContent = q;
				return b;
			}),
		);
	};

	// Whether the answer being drawn has put anything on screen yet.
	let drawn = false;
	const draw = async (e: AskEvent) => {
		if (stopped) return;
		if (e.type !== "suggest" && e.type !== "done") drawn = true;
		switch (e.type) {
			case "tool":
				return out(toolLine(e).replace(CONTROL, (c) => (c === "\x1b" ? c : "")) + "\r\n");
			case "text":
				return typeLines(wrapText(e.text.replace(CONTROL, ""), term.cols));
			case "widget":
				return drawWidget(e);
			case "heading":
				return drawHeading(e);
			case "suggest":
				return setSuggestions(e.questions);
			case "error":
				return typeLines(wrapText(`${DIM}${e.text.replace(CONTROL, "")}${RESET}`, term.cols));
			case "doodle":
				return drawSticker(e.name);
			case "done":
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
		drawn = false;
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
			if (ch >= " " && input.length < MAX_QUESTION) {
				input += ch;
				term.write(ch);
			}
		}
	});
	suggestBar.addEventListener(
		"click",
		(e) => {
			const b = (e.target as HTMLElement).closest("button");
			if (b?.textContent) void run(b.textContent);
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
