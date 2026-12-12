// The terminal page (src/pages/chat.astro): one xterm.js terminal that
// draws the core's events. Text is typed into the terminal; a widget gets
// blank rows, and a decoration pins real DOM over exactly those rows, so the
// terminal seems to stop, show the widget, and carry on.
//
// Answers come from the /ask Worker when PUBLIC_ASK_URL is set, and from the
// same core running in the page otherwise.

import "@xterm/xterm/css/xterm.css";
import { Terminal, type IDecoration, type IMarker } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { ask, MAX_QUESTION, opening } from "../../worker/src/core/ask";
import { decodeEvents, type AskEvent, type HeadingEvent, type WidgetEvent } from "../../worker/src/core/events";
import { localSources } from "./local";
import { ACCENT, DIM, osc8, RESET, safeHref, toolLine, widgetRows, wrapText } from "./render";

const ASK_URL = (import.meta.env.PUBLIC_ASK_URL as string | undefined)?.replace(/\/$/, "") || "";
const PROMPT = `${ACCENT}you${RESET}${DIM}@tristan${RESET} ~ $ `;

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
	const link = cssColor("--hyperlink", "#2952cc");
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
 *  underline that opens its answer right under the heading when clicked.
 *  Text only, never HTML. A phrase is a span with the button role rather
 *  than a <button>, so a long one can wrap across lines like the words round
 *  it. */
function headingElement(h: HeadingEvent, onToggle: (link: HTMLElement, q: string) => void): HTMLElement {
	const block = document.createElement("div");
	block.className = "th-block";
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
		link.setAttribute("aria-expanded", "false");
		link.tabIndex = 0;
		link.addEventListener("click", () => onToggle(link, part.ask));
		link.addEventListener("keydown", (e) => {
			if (e.key !== "Enter" && e.key !== " ") return;
			e.preventDefault();
			onToggle(link, part.ask);
		});
		p.append(link);
	}
	block.append(p);
	return block;
}

/** One answer's events as DOM for the panel under a heading: the question,
 *  tool calls, text, widgets and links, in the order they come. */
function panelPart(e: AskEvent): HTMLElement | null {
	const el = (tag: string, cls: string, text: string) => {
		const n = document.createElement(tag);
		n.className = cls;
		n.textContent = text;
		return n;
	};
	switch (e.type) {
		case "tool":
			return el(
				"div",
				"tp-tool",
				`▸ ${e.name}(${Object.entries(e.args)
					.map(([k, v]) => `${k}: ${v}`)
					.join(", ")})`,
			);
		case "text":
			return el("p", "tp-text", e.text);
		case "error":
			return el("p", "tp-text tp-dim", e.text);
		case "heading":
			return el("p", "tp-text", e.parts.map((p) => (typeof p === "string" ? p : p.text)).join(""));
		case "widget":
			return widgetElement(e);
		case "link": {
			const href = safeHref(e.href);
			if (!href) return el("p", "tp-text", e.text);
			const a = el("a", "tp-link", `→ ${e.text}`) as HTMLAnchorElement;
			a.href = href;
			a.target = "_blank";
			a.rel = "noopener noreferrer";
			return a;
		}
		default:
			return null;
	}
}

export async function start(root: HTMLElement, suggestBar: HTMLElement) {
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
		linkHandler: { activate: (_e, uri) => window.open(uri, "_blank", "noopener") },
	});
	const fit = new FitAddon();
	term.loadAddon(fit);
	term.open(root);
	fit.fit();
	new ResizeObserver(() => {
		try {
			fit.fit();
		} catch {
			// mid-teardown
		}
	}).observe(root);
	// Follow the site's light/dark toggle.
	new MutationObserver(() => (term.options.theme = theme())).observe(document.documentElement, {
		attributes: true,
		attributeFilter: ["data-theme"],
	});
	const screen = term.element!.querySelector<HTMLElement>(".xterm-screen")!;
	const out = (s: string) => new Promise<void>((r) => term.write(s, r));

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
	const decorations: IDecoration[] = [];
	const cellHeight = () => screen.clientHeight / term.rows;
	const pin = async (rows: number, cls: string, content: HTMLElement) => {
		const marker: IMarker = term.registerMarker(0);
		await out("\r\n".repeat(rows));
		const deco = term.registerDecoration({ marker, x: 0, width: term.cols, height: rows, layer: "top" });
		if (!deco) return;
		deco.onRender((el) => {
			if (!el.dataset.ready) {
				el.dataset.ready = "1";
				el.classList.add(cls);
				el.append(content);
			}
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
		decorations.push(deco);
	};
	const drawWidget = (w: WidgetEvent) => pin(widgetRows(w), "tw", widgetElement(w));
	// A heading takes as many rows as its text needs at the terminal's width,
	// measured off screen first, plus one of air.
	const drawHeading = async (h: HeadingEvent) => {
		const content = headingElement(h, togglePanel);
		const probe = document.createElement("div");
		probe.className = "th-wrap";
		probe.style.cssText = `position:absolute;visibility:hidden;left:0;top:0;width:${screen.clientWidth}px`;
		probe.append(content);
		root.append(probe);
		const height = probe.getBoundingClientRect().height;
		probe.remove();
		await pin(Math.max(2, Math.ceil(height / cellHeight()) + 1), "th-wrap", content);
	};

	// A heading's link opens its answer in a panel right under the heading,
	// over the lines below, instead of at the prompt. One panel at a time;
	// the link again, Escape, the close button or a click elsewhere shuts it.
	let panel: { link: HTMLElement; el: HTMLElement } | null = null;
	const closePanel = (refocus = false) => {
		if (!panel) return;
		const { link, el } = panel;
		panel = null;
		el.closest(".xterm-decoration")?.classList.remove("th-open");
		link.setAttribute("aria-expanded", "false");
		link.classList.remove("is-open");
		el.remove();
		if (refocus) link.focus();
	};
	/** Keeps an open panel inside the terminal's screen, scrolling within. */
	const fitPanel = () => {
		if (!panel) return;
		const room = screen.getBoundingClientRect().bottom - panel.el.getBoundingClientRect().top - 8;
		panel.el.style.maxHeight = `${Math.max(96, room)}px`;
	};
	let panels = 0;
	function togglePanel(link: HTMLElement, q: string) {
		const same = panel?.link === link;
		closePanel();
		if (same) return;
		const block = link.closest<HTMLElement>(".th-block");
		if (!block) return;
		const el = document.createElement("div");
		el.className = "tp";
		el.id = `tp-${++panels}`;
		el.setAttribute("role", "region");
		el.setAttribute("aria-label", q);
		const close = document.createElement("button");
		close.type = "button";
		close.className = "tp-close";
		close.textContent = "×";
		close.setAttribute("aria-label", "Close");
		close.addEventListener("click", () => closePanel(true));
		const asked = document.createElement("div");
		asked.className = "tp-ask";
		asked.textContent = `$ ${q}`;
		el.append(close, asked);
		block.append(el);
		block.closest(".xterm-decoration")?.classList.add("th-open");
		link.setAttribute("aria-expanded", "true");
		link.setAttribute("aria-controls", el.id);
		link.classList.add("is-open");
		panel = { link, el };
		fitPanel();
		void (async () => {
			try {
				for await (const e of events(q)) {
					if (panel?.el !== el) return;
					const part = panelPart(e);
					if (part) el.append(part);
				}
			} catch {
				if (panel?.el === el) el.append(Object.assign(document.createElement("p"), { className: "tp-text tp-dim", textContent: "That didn't load. Try the link again." }));
			}
		})();
	}
	// Capture: the terminal swallows Escape once it reaches its textarea.
	document.addEventListener(
		"keydown",
		(e) => {
			if (e.key === "Escape" && panel) closePanel(true);
		},
		true,
	);
	document.addEventListener("pointerdown", (e) => {
		if (!panel) return;
		const t = e.target as Node;
		if (panel.el.contains(t) || panel.link.contains(t)) return;
		closePanel();
	});
	term.onScroll(fitPanel);
	term.onRender(fitPanel);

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

	const draw = async (e: AskEvent) => {
		switch (e.type) {
			case "tool":
				return out(toolLine(e) + "\r\n");
			case "text":
				return typeLines(wrapText(e.text, term.cols));
			case "widget":
				return drawWidget(e);
			case "heading":
				return drawHeading(e);
			case "link": {
				const href = safeHref(e.href);
				return out(href ? `  → ${osc8(e.text, href)}\r\n` : `  ${e.text}\r\n`);
			}
			case "suggest":
				return setSuggestions(e.questions);
			case "error":
				return typeLines(wrapText(`${DIM}${e.text}${RESET}`, term.cols));
			case "doodle":
			case "done":
				return;
		}
	};

	async function* remote(path: string, q?: string): AsyncGenerator<AskEvent> {
		const url = `${ASK_URL}${path}${q === undefined ? "" : `?q=${encodeURIComponent(q)}`}`;
		const res = await fetch(url);
		if (!res.ok || !res.body) throw new Error(`ask ${res.status}`);
		yield* decodeEvents(res.body);
	}

	/** One answer's events, from the Worker if set, else from the page's own core. */
	async function* events(q: string | null): AsyncGenerator<AskEvent> {
		if (ASK_URL) {
			try {
				yield* remote(q === null ? "/opening" : "/ask", q ?? undefined);
				return;
			} catch {
				yield { type: "error", text: "(the /ask Worker didn't answer, so this page answered on its own)" };
			}
		}
		yield* q === null ? opening() : ask(q, localSources);
	}

	/** Draws one answer into the terminal. */
	const answer = async (q: string | null) => {
		for await (const e of events(q)) await draw(e);
	};

	let busy = true;
	let input = "";
	const prompt = async () => {
		await out("\r\n" + PROMPT);
		busy = false;
	};
	const submit = async (q: string) => {
		busy = true;
		await out("\r\n");
		q = q.trim();
		if (q) await answer(q);
		await prompt();
	};
	/** Types a question into the prompt, as if the visitor had, and asks it. */
	const run = async (q: string) => {
		if (busy) return;
		busy = true;
		await out("\x1b[2K\r" + PROMPT);
		for (const ch of q) {
			await out(ch);
			await wait(16);
		}
		input = "";
		await submit(q);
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
	suggestBar.addEventListener("click", (e) => {
		const b = (e.target as HTMLElement).closest("button");
		if (b?.textContent) void run(b.textContent);
	});

	// The opening: a typed command, then what the core says first.
	await out(`${DIM}$${RESET} `);
	for (const ch of "whoami") {
		await out(ch);
		await wait(40);
	}
	await out("\r\n\r\n");
	await answer(null);
	await prompt();
	if (innerWidth >= 560) term.focus();
	// For tests and poking at it in the console.
	Object.assign(window, { __terminal: { term, run, decorations, busy: () => busy } });
}
