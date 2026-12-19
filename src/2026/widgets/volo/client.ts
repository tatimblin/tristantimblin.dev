// The chart's season bands pick the linescore under it (by click or arrow
// key), and the header's pill flips the chart between the run and the win
// differential. The bands are rendered disabled and the pill hidden, and only
// made live here, so neither is a control that does nothing. Only the current
// season's linescore is in the page; another's panel is built here, from the
// JSON beside the stack, the first time its band is picked, and kept.
import { showFace } from "@whois/design-system/lib/faces";
import { stepFromKey } from "@whois/design-system/lib/keys";
import type { WidgetContext } from "@whois/design-system/lib/widgets";
import type { LinescorePanel } from "./volo";

// The design system's classes for what Volo.astro renders through <Mono> and
// <VisuallyHidden>; tests/volo.spec.ts holds a built panel to the server's.
const MONO = "ds-mono ds-mono--variant-value ds-mono--tone-";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string | number) {
	const node = document.createElement(tag);
	for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
	if (text !== undefined) node.textContent = String(text);
	return node;
}

/** The panel Volo.astro renders for the current season, for any other. */
function buildPanel(panel: LinescorePanel): HTMLElement {
	const face = el("div", {
		class: "ds-face wx-vl-panel",
		"aria-hidden": "true",
		"data-volo-panel": String(panel.index),
		"data-face": String(panel.index),
	});
	const head = el("div", { class: "wx-vl-ls-head" });
	head.append(el("span", { class: `${MONO}primary ds-mono--truncate-true wx-vl-ls-name` }, panel.name));
	if (panel.live) head.append(el("span", { class: `${MONO}tertiary wx-vl-live` }, "· live"));
	head.append(el("span", { class: `${MONO}secondary wx-vl-ls-sum` }, panel.sum));

	const table = el("table", { class: "wx-vl-ls" });
	table.append(
		el("caption", { class: "ds-visually-hidden" }, `${panel.name} linescore: runs for and against, game by game`),
	);
	const top = el("tr");
	top.append(el("td"));
	for (const { label, result, title } of panel.columns) {
		const th = el("th", { scope: "col", "data-result": result, ...(title && { title }) });
		th.append(el("span", { class: "wx-vl-strip" }), label);
		top.append(th);
	}
	top.append(el("th", { scope: "col" }, "R"));
	const body = el("tbody");
	panel.rows.forEach((cells, side) => {
		const tr = el("tr");
		tr.append(el("th", { scope: "row" }, side === 0 ? "Us" : "Them"));
		for (const [text, ...attrs] of cells) tr.append(el("td", Object.fromEntries(attrs.map((a) => [a, ""])), text));
		tr.append(el("td", { class: "wx-vl-total" }, panel.totals[side]));
		body.append(tr);
	});
	const thead = el("thead");
	thead.append(top);
	table.append(thead, body);
	face.append(head, table);
	return face;
}

const MODES = { run: "run differential", win: "win differential" } as const;
type Mode = keyof typeof MODES;

export function mount(widget: HTMLElement, { signal }: WidgetContext) {
	const stack = widget.querySelector<HTMLElement>("[data-volo-panels]");
	if (!stack) return;
	const bands = Array.from(widget.querySelectorAll<HTMLButtonElement>("[data-volo-season]"));
	const pill = widget.querySelector<HTMLButtonElement>("[data-volo-mode]");
	const fixed = widget.querySelector<HTMLElement>(".wx-vl-mode--static");
	const medals = Array.from(widget.querySelectorAll<HTMLElement>("[data-volo-medal]"));
	const json = widget.querySelector("[data-volo-linescores]");
	let others: LinescorePanel[] | null = null;

	// A season's panel: in the stack already, or built from the JSON and added
	// hidden, its start style committed so it fades in like the server's.
	const panelFor = (i: number) => {
		if (stack.querySelector(`[data-face="${i}"]`)) return;
		others ??= JSON.parse(json?.textContent || "[]") as LinescorePanel[];
		const panel = others.find((p) => p.index === i);
		if (!panel) return;
		const face = buildPanel(panel);
		stack.append(face);
		getComputedStyle(face).opacity;
	};

	let index = Math.max(0, bands.findIndex((band) => band.hasAttribute("aria-current")));

	// The picked band is current and the one tab stop; its panel shows.
	const select = (to: number) => {
		index = Math.min(bands.length - 1, Math.max(0, to));
		bands.forEach((band, i) => {
			if (i === index) band.setAttribute("aria-current", "true");
			else band.removeAttribute("aria-current");
			band.tabIndex = i === index ? 0 : -1;
		});
		panelFor(index);
		showFace(stack, String(index));
		for (const medal of medals) medal.hidden = Number(medal.dataset.voloMedal) !== index;
	};

	// The pill names the mode showing; its accessible name says both.
	const setMode = (mode: Mode) => {
		widget.dataset.mode = mode;
		const other: Mode = mode === "run" ? "win" : "run";
		pill?.setAttribute("aria-label", `Showing the ${MODES[mode]}. Show the ${MODES[other]}`);
	};

	const on = { signal };
	for (const band of bands) {
		band.addEventListener("click", () => select(Number(band.dataset.voloSeason)), on);
		band.disabled = false;
	}
	pill?.addEventListener("click", () => setMode(widget.dataset.mode === "win" ? "run" : "win"), on);
	widget.addEventListener(
		"keydown",
		(event) => {
			if (!(event.target as HTMLElement).closest("[data-volo-season]")) return;
			const step = stepFromKey(event, index, bands.length - 1);
			if (step === null) return;
			event.preventDefault();
			select(step);
			bands[index].focus();
		},
		on,
	);

	setMode(widget.dataset.mode === "win" ? "win" : "run");
	if (pill) {
		pill.hidden = false;
		if (fixed) fixed.hidden = true;
	}

	return () => {
		for (const band of bands) band.disabled = true;
	};
}
