// The weeks chart scrubs time. Press on it and drag: the day under the
// pointer is picked (the thin white marker follows) until it is released,
// when it goes back to the last day; a hover does nothing, and on touch a
// vertical swipe scrolls the page and cancels it. The chart is a slider too,
// so the arrow keys step a day, Page Up/Down a week, Home/End the ends, and
// Escape or leaving it goes back to the last day. For the picked day the figure
// shows the heat as of that day and the Figure that day's week's change; its
// date replaces the chart's ends, and the other weeks step back.
//
// Every day's figure and every week's readings were computed at build time
// (./hevy.ts cardModel) and arrive as JSON, so this only looks them up and
// writes them: no network, no persisted state. A burst of pointer moves is
// one write a frame (ctx.frame), and nothing runs between presses.
// The chart's box is read on the first move after the pointer enters it, a
// resize or a scroll, and on a tap.
import type { WidgetContext } from "@whois/design-system/lib/widgets";
import { stepFromKey } from "@whois/design-system/lib/keys";
import { addDays } from "@whois/domain/time";
import { CHART_W, type ClientData, dayAt, dayValueText, dayX, longDate } from "./shared";

/** What the card shows: a day (0 = the oldest), where along the chart the
 *  marker stands, and whether a tap or a key holds it there. */
interface Scrub {
	day: number;
	x: number;
	pinned: boolean;
}

/** The chart's parts the card writes to. */
interface Parts {
	plot: HTMLElement;
	num: HTMLElement;
	date: HTMLElement;
	weeks: SVGGElement[];
	glow: SVGRectElement;
	layers: HTMLImageElement[];
}

/** The picture becomes a slider over the days (DS BarGraph's pattern: the
 *  role arrives with the script that answers it). */
function makeSlider(plot: HTMLElement, last: number) {
	const name = (plot.getAttribute("aria-label") ?? "").split(". ")[0]!;
	plot.setAttribute("role", "slider");
	plot.setAttribute("aria-label", name);
	plot.setAttribute("aria-valuemin", "0");
	plot.setAttribute("aria-valuemax", String(last));
	plot.tabIndex = 0;
}

/** A layer no day in view lights yet starts hidden (so unloaded); it is
 *  un-hidden at opacity 0 once the card is reached for, so it can fade in.
 *  Returns the wake, for a press to call too. */
function wakeOnIntent(widget: HTMLElement, layers: HTMLImageElement[], data: ClientData, signal: AbortSignal) {
	let woken = false;
	const wake = () => {
		if (woken) return;
		woken = true;
		layers.forEach((img, i) => {
			if (!img.hidden || !data.days.some((d) => d[i])) return;
			img.style.opacity = "0";
			img.hidden = false;
		});
	};
	for (const type of ["pointerenter", "focusin", "touchstart"])
		widget.addEventListener(type, wake, { signal, passive: true });
	return wake;
}

/** What the card shows, written once a frame however often it changes:
 *  `show(scrub)` picks a day (null: the last, unpicked). */
function painter({ plot, num, date, weeks, glow, layers }: Parts, data: ClientData, last: number, frame: WidgetContext["frame"]) {
	const n = data.weeks.length;
	// The glow is a fixed number of screen pixels wide, whatever the chart's
	// stretch: its width in chart units follows the plot's rendered width.
	const glowPx = Number(glow.dataset.px ?? 5);
	let glowW = Number(glow.getAttribute("width") ?? 0);
	// Sized from the ResizeObserver's own measurement, never a layout read:
	// it fires once as observing starts, and again only when the width moves.
	let plotW = 0;
	const sizeGlow = (w: number) => {
		if (!w || w === plotW) return false;
		plotW = w;
		glowW = (glowPx * CHART_W) / w;
		glow.setAttribute("width", String(glowW));
		return true;
	};

	let scrub: Scrub | null = null;
	let queued = false;
	const setText = (el: HTMLElement, text: string) => {
		if (el.textContent !== text) el.textContent = text;
	};
	const write = () => {
		queued = false;
		const day = scrub?.day ?? last;
		const week = Math.floor(day / 7);
		const x = scrub?.x ?? dayX(last, n);
		glow.setAttribute("x", String(x - glowW / 2));
		plot.classList.toggle("is-scrubbing", Boolean(scrub));
		weeks.forEach((g, i) => g.classList.toggle("is-active", Boolean(scrub) && i === week));
		if (scrub) {
			setText(date, longDate(addDays(data.start, day)));
			date.style.left = `${((x / CHART_W) * 100).toFixed(2)}%`;
			date.dataset.align = x < CHART_W * 0.12 ? "start" : x > CHART_W * 0.88 ? "end" : "";
			date.toggleAttribute("data-pinned", scrub.pinned);
		}
		setText(num, data.weeks[week]!.num);
		const figure = data.days[day]!;
		layers.forEach((img, i) => {
			const o = figure[i] ?? 0;
			if (o && img.hidden) img.hidden = false;
			img.style.opacity = String(o);
		});
		plot.setAttribute("aria-valuenow", String(day));
		plot.setAttribute("aria-valuetext", dayValueText(data, day));
		return false;
	};
	const show = (next: Scrub | null) => {
		scrub = next;
		if (!queued) {
			queued = true;
			frame(write);
		}
	};
	return {
		get scrub() {
			return scrub;
		},
		show,
		/** The plot is `w` px wide: keep the glow its pixels wide. */
		resized: (w: number) => sizeGlow(w) && show(scrub),
	};
}
type Painter = ReturnType<typeof painter>;

/** Pointer x → chart units. The box is read once and kept until the pointer
 *  leaves, the chart is resized or the page scrolls under it (a wheel
 *  while hovering), so a run of moves reads it once. */
function chartBox(plot: HTMLElement, card: Painter, signal: AbortSignal) {
	let box: DOMRect | null = null;
	const measure = () => (box = plot.getBoundingClientRect());
	const forget = () => {
		box = null;
	};
	window.addEventListener("scroll", forget, { signal, passive: true });

	// A resize restretches the chart: keep the glow its pixels wide.
	const resized = new ResizeObserver(([entry]) => {
		forget();
		if (entry) card.resized(entry.contentRect.width);
	});
	resized.observe(plot);
	signal.addEventListener("abort", () => resized.disconnect());
	return { measure, forget, read: () => box ?? measure() };
}
type ChartBox = ReturnType<typeof chartBox>;

/** Press and drag: the pointer is captured, so the drag keeps scrubbing
 *  past the chart's ends and the release always arrives. */
function bindPointer(widget: HTMLElement, plot: HTMLElement, card: Painter, box: ChartBox, wake: () => void, n: number, last: number, signal: AbortSignal) {
	const at = (event: PointerEvent | MouseEvent): Scrub => {
		const r = box.read();
		const x = Math.min(CHART_W, Math.max(0, ((event.clientX - r.left) / r.width) * CHART_W));
		const { day } = dayAt(x, n, last);
		// Past the last day (the week's days to come), the marker stays on it.
		return { day, x: day === last ? Math.min(x, dayX(last, n)) : x, pinned: false };
	};
	let pressed: number | null = null;
	const release = () => {
		if (pressed === null) return;
		pressed = null;
		box.forget();
		plot.classList.remove("is-pressed");
		card.show(null);
	};
	plot.addEventListener(
		"pointerdown",
		(e) => {
			if (e.button !== 0 || pressed !== null) return;
			pressed = e.pointerId;
			plot.setPointerCapture(e.pointerId);
			plot.classList.add("is-pressed");
			wake();
			box.measure();
			card.show(at(e));
		},
		{ signal },
	);
	plot.addEventListener(
		"pointermove",
		(e) => {
			if (e.pointerId === pressed) card.show(at(e));
		},
		{ signal },
	);
	for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
		plot.addEventListener(type, (e) => (e as PointerEvent).pointerId === pressed && release(), { signal });
	// A day picked by the keys stays until a press elsewhere on the page.
	document.addEventListener(
		"pointerdown",
		(e) => {
			if (card.scrub?.pinned && !widget.contains(e.target as Node)) card.show(null);
		},
		{ signal, passive: true },
	);
}

/** The arrow keys step a day, Page Up/Down a week, Home/End the ends; Escape
 *  or leaving the chart goes back to the last day. */
function bindKeys(plot: HTMLElement, card: Painter, n: number, last: number, signal: AbortSignal) {
	plot.addEventListener(
		"keydown",
		(e) => {
			const now = card.scrub?.day ?? last;
			let day: number | null;
			if (e.key === "PageUp") day = Math.max(0, now - 7);
			else if (e.key === "PageDown") day = Math.min(last, now + 7);
			else if (e.key === "Escape") return card.show(null);
			else day = stepFromKey(e, now, last);
			if (day === null) return;
			e.preventDefault();
			card.show({ day, x: dayX(day, n), pinned: true });
		},
		{ signal },
	);
	plot.addEventListener("blur", () => card.scrub && card.show(null), { signal });
}

export function mount(widget: HTMLElement, { signal, frame }: WidgetContext) {
	const json = widget.querySelector<HTMLScriptElement>("[data-hv-data]");
	const plot = widget.querySelector<HTMLElement>("[data-hv-plot]");
	const num = widget.querySelector<HTMLElement>("[data-hv-num]");
	const date = widget.querySelector<HTMLElement>("[data-hv-date]");
	const weeks = [...widget.querySelectorAll<SVGGElement>("[data-hv-week]")];
	const glow = widget.querySelector<SVGRectElement>("[data-hv-glow]");
	const layers = [...widget.querySelectorAll<HTMLImageElement>("[data-hv-layer]")];
	if (!json || !plot || !num || !date || !glow) return;

	const data = JSON.parse(json.textContent ?? "{}") as ClientData;
	const n = data.weeks.length;
	// The last day is yesterday: the newest week is usually in progress, and
	// its days still to come are not on the slider.
	const last = data.days.length - 1;
	if (!n || weeks.length !== n || last < (n - 1) * 7 || last >= n * 7) return;

	makeSlider(plot, last);
	const wake = wakeOnIntent(widget, layers, data, signal);
	const card = painter({ plot, num, date, weeks, glow, layers }, data, last, frame);
	const box = chartBox(plot, card, signal);
	card.show(null); // the slider's value: the last day
	bindPointer(widget, plot, card, box, wake, n, last, signal);
	bindKeys(plot, card, n, last, signal);
}
