// The chat before its client is in. The page's shell (index.astro: the
// intro, the prompt line, the opening's suggestions) is drawn by the server,
// and the client (page.ts, client.ts) comes after the first paint, by a
// dynamic import. A tap on a suggestion, or Enter in the prompt line, in that
// gap is held here, the latest one, and handed to the client when it starts
// (`takeEarly`), which replays it once, through its own listeners: the
// form submitted again, the suggestion clicked again. Meanwhile the line
// stays as typed and usable, and a tapped suggestion shows as pressed. This file is the
// page's first script's, so it imports nothing: the client never imports it,
// it's handed `takeEarly` (page.ts's boot).

/** What was asked before the client was in, to replay once it is. */
export type Early = () => void;

/** dom.ts's byPointer, here so the first script imports nothing. */
const byPointer = (e: MouseEvent) => e.detail > 0 || Boolean((e as Partial<PointerEvent>).pointerType);

let held: Early | null = null;
let pressed: HTMLElement | null = null;
let holding: AbortController | null = null;

/** Marks `chip` as the held one, or none. */
function press(chip: HTMLElement | null) {
	pressed?.removeAttribute("data-pressed");
	pressed = chip;
	chip?.setAttribute("data-pressed", "");
}

/** Holds what the shell is asked until the client takes it: the latest
 *  of an Enter in the line, a suggestion pressed, or typing after one (which
 *  drops it, as a click on it now would type over the line). Does nothing
 *  off the chat. */
export function holdEarly() {
	const form = document.getElementById("chat-form") as HTMLFormElement | null;
	const input = document.getElementById("chat-q") as HTMLInputElement | null;
	const bar = document.getElementById("chat-suggest");
	if (!form || !input || !bar) return;
	holding = new AbortController();
	const { signal } = holding;
	form.addEventListener(
		"submit",
		(e) => {
			e.preventDefault();
			press(null);
			// A form left behind by a swap submits nothing.
			held = input.value.trim() ? () => form.requestSubmit() : null;
		},
		{ signal },
	);
	bar.addEventListener(
		"click",
		(e) => {
			const chip = (e.target as Element).closest("button");
			if (!chip) return;
			press(chip);
			// Clicked again as it was: a pointer's click has a detail.
			const detail = byPointer(e) ? 1 : 0;
			held = () => chip.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
		},
		{ signal },
	);
	input.addEventListener(
		"input",
		() => {
			if (pressed) held = null;
			press(null);
		},
		{ signal },
	);
}

/** Stops holding, and gives the client what was asked meanwhile, if anything. */
export function takeEarly(): Early | null {
	holding?.abort();
	holding = null;
	press(null);
	const h = held;
	held = null;
	return h;
}
