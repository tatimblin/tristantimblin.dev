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

/** Follows `scroller` as it or `log` grows, until `signal` aborts. */
export function followScroll(scroller: HTMLElement, log: HTMLElement, signal: AbortSignal): Follow {
	let follow = true;
	// The column's size when last seen: a scroll the browser makes as the
	// column resizes (scroll anchoring, a clamp) isn't the visitor scrolling
	// away, so it leaves `follow` as it was.
	const size = () => `${scroller.clientWidth}x${scroller.clientHeight}`;
	let seen = size();
	// Only a scroll up leaves the answer: the page's own scroll down can be
	// short of a bottom that grew again before its event came.
	let top = scroller.scrollTop;
	scroller.addEventListener(
		"scroll",
		() => {
			const up = scroller.scrollTop < top;
			top = scroller.scrollTop;
			if (size() !== seen) return;
			if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < FOLLOW_SLACK) follow = true;
			else if (up) follow = false;
		},
		{ passive: true, signal },
	);
	const changed = () => {
		if (follow) scroller.scrollTop = scroller.scrollHeight;
	};
	// The window resized (or the keyboard opened, or an image loaded): a
	// visitor at the bottom stays there, with the prompt line in view.
	const resized = new ResizeObserver(() => {
		seen = size();
		changed();
	});
	resized.observe(scroller);
	resized.observe(log);
	signal.addEventListener("abort", () => resized.disconnect());
	return {
		changed,
		resume: () => {
			follow = true;
		},
	};
}
