// Scroll-follow: the column follows the answer down while the visitor is at
// the bottom, and leaves them be once they scroll up to read.

/** How close to the bottom (px) still counts as following the answer. */
const FOLLOW_SLACK = 48;

export interface Follow {
	/** The drawing grew: to the bottom, if following. */
	changed(): void;
	/** Follow again (a new question was asked). */
	resume(): void;
}

/** Follows `scroller` as it or `log` grows, until `signal` aborts. The
 *  scroller is the page's (document.scrollingElement), whose scrolls the
 *  window hears, or a box of its own. */
export function followScroll(scroller: HTMLElement, log: HTMLElement, signal: AbortSignal): Follow {
	let follow = true;
	// The column's size when last seen: a scroll the browser makes as the
	// column resizes (scroll anchoring, a clamp) isn't the visitor scrolling
	// away, so it leaves `follow` as it was.
	const size = () => `${scroller.clientWidth}x${scroller.clientHeight}`;
	let seen = size();
	// Only a scroll up leaves the answer: the page's own scroll down can be
	// short of a bottom that grew again before its event came.
	const page = scroller === document.scrollingElement;
	let top = scroller.scrollTop;
	// Carried behind the open tray, the chat scrolls inside its own column
	// (chat.css): a reply that goes on there still follows down, and the
	// window's scrolls (the tray's page, which doesn't scroll) aren't the
	// visitor's in the chat.
	const behind = () => (page ? log.closest<HTMLElement>(".chat-sheet-backdrop .chat-scroll") : null);
	const box = () => behind() || scroller;
	(page ? window : scroller).addEventListener(
		"scroll",
		() => {
			if (behind()) return;
			const up = scroller.scrollTop < top;
			top = scroller.scrollTop;
			if (size() !== seen) return;
			if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < FOLLOW_SLACK) follow = true;
			else if (up) follow = false;
		},
		{ passive: true, signal },
	);
	// Only a scroll that moves: any write, even to where it is, stops iOS's
	// rubber band (and with it a pull to refresh, whose toolbar resizes the
	// window, which follows here), as does one while it's pulled past the top.
	const changed = () => {
		const b = box();
		if (follow && b.scrollTop >= 0 && b.scrollHeight - b.clientHeight - b.scrollTop > 1) b.scrollTop = b.scrollHeight;
	};
	// The answer grew (or an image loaded), or the scroller's box resized:
	// a visitor at the bottom stays there, with the prompt line in view.
	// Not while the log is empty: on a short phone the opening runs past
	// the screen, and its first sizing would scroll the site header away.
	const resized = new ResizeObserver(() => {
		seen = size();
		if (log.firstChild) changed();
	});
	resized.observe(log);
	if (!page) resized.observe(scroller);
	signal.addEventListener("abort", () => resized.disconnect());
	// The page's box doesn't change when the window does: the window says
	// so. Not the visual viewport: on iOS it resizes all through the
	// keyboard's slide and while the page scrolls under it, and each scroll
	// to the bottom there fought Safari's own keeping of the focused prompt
	// in view (the jumps). Safari keeps the prompt above the keyboard itself.
	if (page) {
		const onResize = () => {
			seen = size();
			changed();
		};
		window.addEventListener("resize", onResize, { passive: true, signal });
		// A phone's keyboard opening: once it has settled, to the end (the
		// prompt, chat.css), where Safari before 27.3 parks a focused input
		// high. Only in the second after focus: following every visual
		// viewport resize fought Safari as the visitor scrolled (#230).
		const vv = globalThis.visualViewport;
		if (vv && matchMedia("(pointer: coarse)").matches) {
			let timer = 0;
			let until = 0;
			const settle = () => {
				clearTimeout(timer);
				timer = window.setTimeout(() => !behind() && (follow = true) && changed(), 150);
			};
			vv.addEventListener("resize", () => performance.now() < until && settle(), { passive: true, signal });
			// The keyboard going: the suggestions are back under the prompt
			// (chat.css), so to the new end, once they've laid out.
			log.parentElement?.addEventListener("focusout", () => requestAnimationFrame(() => !behind() && changed()), { signal });
			log.parentElement?.addEventListener(
				"focusin",
				(e) => {
					if (!(e.target instanceof HTMLInputElement)) return;
					until = performance.now() + 1000;
					settle();
				},
				{ signal },
			);
			signal.addEventListener("abort", () => clearTimeout(timer));
		}
	}
	return {
		changed,
		resume: () => {
			follow = true;
		},
	};
}
