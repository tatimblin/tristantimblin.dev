// The screen-reader announcer: the page's visually hidden status region.
// The log isn't live (streamed text would be read a word at a time), so each
// finished answer is said here once.

const SAY_DELAY_MS = 50;

export function announcer(status: HTMLElement) {
	let saying: ReturnType<typeof setTimeout> | undefined;
	/** Puts `text` in the region now, dropping an answer about to be said. */
	const now = (text: string) => {
		clearTimeout(saying);
		status.textContent = text;
	};
	return {
		now,
		/** Says a finished answer: the region emptied first, so the same
		 *  words twice are still heard. */
		say(words: string) {
			now("");
			if (words) saying = setTimeout(() => (status.textContent = `Tristan: ${words}`), SAY_DELAY_MS);
		},
	};
}
