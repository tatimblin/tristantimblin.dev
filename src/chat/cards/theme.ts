// theme@2 as DOM: the page's theme as a design system's token sheet, in
// the terminal's voice. A row per colour (its swatch in the colour itself,
// its hex, and for the ink and the accent the contrast on the paper,
// graded), the two derived colours, the prompt's style with a tiny sample
// of its segments, the faces the page sets in, and the footer.
//
// ACTIVE OR PAST. The newest theme card whose theme is the page's (by
// value) is the active one: its values are editable in place. A hex is an
// inline field (Enter or leaving it keeps it, Esc puts it back), a swatch
// opens the native colour picker (dragging previews; choosing keeps), the
// prompt's style toggles, and the name is a field too. Every kept edit is
// made readable first (fixContrast: a contrast fix shows as the hex
// snapping and its grade moving), then handed to the page's editor
// (theme-page.ts), which shows it at once and keeps it in the session
// (look.ts). Every other theme card is past: read-only, with ↺ restore in
// its footer, which asks for its theme the same way, and so becomes the
// active card. Each card checks which it is on every theme the page
// applies, the session's socket included; when no card matches (the
// theme changed from elsewhere), the newest takes the page's theme. Without an editor (the
// /design-system catalogue) a card is drawn read-only, neither.
//
// A card is built once per state (`build`) and its values written in
// place (`fill`), so an edit never pulls the focus out from under the
// keyboard. The structure is the same in every state, only the value
// cells swap between text and controls: styling lives in chat.css
// (.chat-theme).

import { h, mono } from "@whois/design-system/dom";
import { theme as themeKind, type ThemeData } from "@whois/chat-protocol/cards/theme";
import { SHARED_FOR } from "@whois/chat-protocol/session";
import { contrast, contrastGrade, derived, fixContrast, HEX, NAME, PROMPT_STYLES, sameTheme, themeVars, type Theme } from "@whois/chat-protocol/theme";
import { canEdit, editTheme, onTheme, paintTheme, themeOnPage } from "../theme-page";
import { renderer, widgetCard } from "./card";

/** The colours a visitor may edit, in the sheet's order. */
const COLOURS = ["paper", "ink", "accent"] as const;
type Colour = (typeof COLOURS)[number];

/** What the page says of the faces it sets in. Fonts aren't part of a
 *  theme; the row is the sheet's specimen. */
const FACES = "Space Mono · DM Sans";

type State = "active" | "past" | "static";

/** One card on the page: the theme it shows, the theme it keeps (`own`:
 *  the one its answer drew, or the visitor's edit on it), its state (null
 *  until checked), whether a check has seen it yet and whether it was ever
 *  on the page. */
interface Sheet {
	root: HTMLElement;
	theme: Theme;
	own: Theme;
	state: State | null;
	checked: boolean;
	attached: boolean;
	show(state: State): void;
	/** Shows the page's theme and becomes the active card, for as long as
	 *  no other card holds it; its own theme stays, for when it's past. */
	adopt(t: Theme): void;
}

const sheets = new Set<Sheet>();
let listening = false;

/** Which card is active: the newest whose theme is the page's. When none
 *  is (the theme changed from elsewhere: another tab, an agent, a change
 *  without a session that kept the page's other half), the newest card
 *  takes the page's theme and is the active one, so there's always one to
 *  edit. A card is checked once it's drawn (it goes on the page in the
 *  same task): one that isn't on the page by then, or was taken off it,
 *  is forgotten, so nothing drawn and dropped is held here. */
function check() {
	const now = themeOnPage();
	const edit = canEdit();
	const on: Sheet[] = [];
	for (const s of sheets) {
		if (s.root.isConnected) {
			s.attached = true;
			on.push(s);
		} else if (s.checked || s.attached) sheets.delete(s);
		s.checked = true;
	}
	on.sort((a, b) => (a.root.compareDocumentPosition(b.root) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
	let active = edit ? on.findLast((s) => sameTheme(s.theme, now)) : undefined;
	if (edit && !active && on.length) {
		active = on.at(-1)!;
		active.adopt(now);
	}
	for (const s of on) s.show(!edit ? "static" : s === active ? "active" : "past");
}

// A colour picker's drag previews on the page without keeping anything.
// Choosing keeps it (the card asks for it); anything else puts the page's
// theme back: the picker's blur or cancel, and since a native picker can
// close without either, the next press or focus anywhere.
let previewing = false;
function unpreview() {
	if (!previewing) return;
	previewing = false;
	document.removeEventListener("pointerdown", unpreview, true);
	document.removeEventListener("focusin", unpreview, true);
	paintTheme(themeOnPage());
}
function preview(t: Theme) {
	paintTheme(t);
	if (previewing) return;
	previewing = true;
	document.addEventListener("pointerdown", unpreview, true);
	document.addEventListener("focusin", unpreview, true);
}

/** A check once the current task's drawing is done: an answer's theme is
 *  applied just before its card is drawn (answer.ts `see`), and checking
 *  in between would have an older card adopt the theme the new card brings. */
let queued = false;
function soon() {
	if (queued) return;
	queued = true;
	queueMicrotask(() => {
		queued = false;
		check();
	});
}

/** "11.2:1 AAA": a ratio and its grade. */
const ratioText = (r: number) => `${(Math.round(r * 10) / 10).toFixed(1)}:1 ${contrastGrade(r)}`;

/** A hex typed: `#rrggbb` or `rrggbb`, either case, lowercased; else null. */
function typedHex(raw: string): string | null {
	const v = raw.trim().toLowerCase();
	const hex = v.startsWith("#") ? v : `#${v}`;
	return HEX.test(hex) ? hex : null;
}

/** A name typed: trimmed, lowercased, its spaces collapsed; null for one
 *  outside the name's charset. */
function typedName(raw: string): string | null {
	const v = raw.trim().toLowerCase().replace(/\s+/g, " ");
	return NAME.test(v) ? v : null;
}

/** An inline field: Enter or leaving it keeps what's typed (`keep`
 *  answers false for a value it can't take, which puts the old one back),
 *  Esc puts the old one back. */
function field(cls: string, label: string, keep: (raw: string) => boolean, max: number): HTMLInputElement {
	const f = h("input", { class: cls, type: "text", "aria-label": label, spellcheck: "false", autocomplete: "off", maxlength: max }) as HTMLInputElement;
	let was = "";
	f.addEventListener("focus", () => (was = f.value));
	const done = () => {
		if (f.value !== was && !keep(f.value)) f.value = was;
		was = f.value;
	};
	f.addEventListener("keydown", (e) => {
		if (e.key === "Enter") {
			e.preventDefault();
			done();
		} else if (e.key === "Escape") {
			e.preventDefault();
			f.value = was;
			f.blur();
		}
	});
	f.addEventListener("blur", done);
	return f;
}

/** Sets a field's or a span's value. */
function put(n: HTMLElement, v: string) {
	if (n.tagName.toLowerCase() === "input") (n as HTMLInputElement).value = v;
	else if (n.textContent !== v) n.textContent = v;
}

/** One colour's row and the nodes `fill` writes. */
interface Row {
	li: HTMLElement;
	swatch: HTMLElement;
	value: HTMLElement;
	pick?: HTMLInputElement;
	grade: HTMLElement;
}

function drawTheme(d: ThemeData): HTMLElement {
	// The header's name and the body are slots, refilled per state.
	const box = h("div", { class: "chat-theme__box" });
	const root = widgetCard("theme", box);
	root.classList.add("chat-theme");
	const nameSlot = h("span", { class: "chat-theme__name-slot" });
	(root.firstElementChild as HTMLElement).append(nameSlot);
	const sheet: Sheet = {
		root,
		theme: d.theme,
		own: d.theme,
		state: null,
		checked: false,
		attached: false,
		show,
		adopt(t) {
			// Not kept: a theme from elsewhere (often the next answer's,
			// heard on the session's socket before its card is drawn)
			// mustn't become this card's.
			sheet.theme = t;
			if (sheet.state === "active") fill(t);
			else show("active");
		},
	};
	let fill = (_t: Theme) => {};

	/** Asks the page for `next`, made readable: this card shows it (the hex
	 *  snapping if its contrast was fixed), then the page does. */
	const ask = (next: Theme) => {
		sheet.theme = sheet.own = fixContrast(next).theme;
		fill(sheet.theme);
		editTheme(sheet.theme);
	};

	/** The card in `state`, built afresh, then filled with its theme. */
	function show(state: State) {
		if (state === sheet.state) return;
		// Only the active card shows a theme not its own (one it adopted).
		if (state !== "active") sheet.theme = sheet.own;
		sheet.state = state;
		root.dataset.state = state;
		const editing = state === "active";

		const name = editing
			? field("chat-theme__name", "theme name", (raw) => {
					const n = typedName(raw);
					if (n) ask({ ...sheet.theme, name: n });
					return !!n;
				}, 24)
			: h("span", { class: "chat-theme__name" });
		nameSlot.replaceChildren(name);

		const colour = (c: Colour): Row => {
			const swatch = h("span", { class: "chat-theme__swatch", "aria-hidden": "true" });
			const grade = h("span", { class: "chat-theme__grade" });
			if (!editing) {
				const value = h("span", { class: "chat-theme__hex" });
				return { li: h("li", { class: "chat-theme__row", "data-token": c }, swatch, h("span", { class: "chat-theme__token" }, c), value, grade), swatch, value, grade };
			}
			const value = field("chat-theme__hex", `${c} colour`, (raw) => {
				const v = typedHex(raw);
				if (v) ask({ ...sheet.theme, [c]: v });
				return !!v;
			}, 7);
			const pick = h("input", { class: "chat-theme__picker", type: "color", "aria-label": `pick the ${c} colour` }) as HTMLInputElement;
			// Dragging previews on the page; choosing keeps it; leaving
			// without choosing puts the page back.
			pick.addEventListener("input", () => preview({ ...sheet.theme, [c]: pick.value }));
			pick.addEventListener("change", () => {
				unpreview();
				ask({ ...sheet.theme, [c]: pick.value.toLowerCase() });
			});
			for (const ev of ["blur", "cancel"]) pick.addEventListener(ev, unpreview);
			const li = h("li", { class: "chat-theme__row", "data-token": c }, h("label", { class: "chat-theme__swatch-pick" }, swatch, pick), h("span", { class: "chat-theme__token" }, c), value, grade);
			return { li, swatch, value, pick, grade };
		};
		const derivedRow = (k: "soft" | "line"): Row => {
			const swatch = h("span", { class: "chat-theme__swatch", "aria-hidden": "true" });
			const value = h("span", { class: "chat-theme__hex" });
			const grade = h("span", { class: "chat-theme__grade" }, "derived");
			return { li: h("li", { class: "chat-theme__row is-derived", "data-token": k }, swatch, h("span", { class: "chat-theme__token" }, k), value, grade), swatch, value, grade };
		};
		const rows = { paper: colour("paper"), ink: colour("ink"), accent: colour("accent"), soft: derivedRow("soft"), line: derivedRow("line") };

		const style = editing ? h("button", { class: "chat-theme__style", type: "button" }) : h("span", { class: "chat-theme__style" });
		if (editing) style.addEventListener("click", () => ask({ ...sheet.theme, prompt: PROMPT_STYLES.find((p) => p !== sheet.theme.prompt)! }));
		const segs = h("span", { class: "chat-theme__sample", "aria-hidden": "true" }, h("span", { class: "chat-theme__seg" }), h("span", { class: "chat-theme__seg" }), h("span", { class: "chat-theme__seg" }));
		const prompt = h(
			"li",
			{ class: "chat-theme__row is-prompt", "data-token": "prompt" },
			h("span", { class: "chat-theme__swatch is-glyph", "aria-hidden": "true" }, "❯"),
			h("span", { class: "chat-theme__token" }, "prompt"),
			style,
			segs,
		);
		const list = h("ul", { class: "chat-theme__sheet" }, ...Object.values(rows).map((r) => r.li), prompt);

		const foot: HTMLElement[] = [];
		if (d.shared) foot.push(h("span", { class: "chat-theme__lasts" }, SHARED_FOR));
		if (state === "past") {
			const restore = h("button", { class: "chat-theme__restore", type: "button" }, "↺ restore");
			restore.addEventListener("click", () => editTheme(sheet.own));
			foot.push(restore);
		}
		box.replaceChildren(
			list,
			h("p", { class: "chat-theme__specimen" }, h("span", { class: "chat-theme__aa", "aria-hidden": "true" }, "Aa"), ` ${FACES}`),
			...(foot.length ? [mono({ as: "p", variant: "text", size: 1, tone: "secondary", class: "chat-theme__foot" }, ...foot)] : []),
		);

		fill = (t) => {
			// The card's own palette, for what it draws in it (the prompt's
			// sample): every value a checked hex. A past card is drawn wholly
			// in the theme it recorded, not the page's: its three colours too,
			// which theme.css derives the card's tokens from ([data-palette]).
			const own = state === "past" ? Object.entries(themeVars(t)).map(([k, v]) => `${k}: ${v}`) : [];
			root.setAttribute("style", [...COLOURS.map((c) => `--sheet-${c}: ${t[c]}`), ...own].join("; "));
			if (own.length) root.dataset.palette = "";
			else delete root.dataset.palette;
			put(name, t.name);
			list.setAttribute("aria-label", `${t.name}: its colours and prompt`);
			const mixed = derived(t);
			const values = { paper: t.paper, ink: t.ink, accent: t.accent, soft: mixed.soft, line: mixed.line };
			for (const [k, r] of Object.entries(rows) as [keyof typeof rows, Row][]) {
				const v = values[k];
				r.swatch.setAttribute("style", `--swatch: ${v}`);
				put(r.value, v);
				if (r.pick) r.pick.value = v;
				if (k === "ink" || k === "accent") put(r.grade, ratioText(contrast(v, t.paper)));
			}
			put(style, t.prompt);
			if (editing) style.title = `switch to ${PROMPT_STYLES.find((p) => p !== t.prompt)}`;
			segs.className = `chat-theme__sample is-${t.prompt}`;
		};
		fill(sheet.theme);
	}

	show("static");
	sheet.state = null;
	sheets.add(sheet);
	if (!listening) {
		listening = true;
		onTheme(soon);
	}
	// It goes on the page right after it's drawn (transcript.ts): check then.
	soon();
	return root;
}

export const themeCard = renderer(themeKind, (d) => drawTheme(d));
