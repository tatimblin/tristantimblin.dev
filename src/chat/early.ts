// The chat before its client is in. The page's shell (index.astro: the
// intro, the prompt line, the opening's suggestions) is drawn by the server,
// and the client (page.ts, client.ts) comes after the first paint, by a
// dynamic import. A tap on a suggestion, or Enter in the prompt line, in that
// gap is held here, the latest one, and handed to the client when it starts
// (`takeEarly`), which asks it once. Meanwhile the line stays as typed and
// usable, and a tapped suggestion shows as pressed. This file is the
// page's first script's, so it imports nothing: the client never imports it,
// it's handed `takeEarly` (page.ts's boot).

/** What was asked before the client was in: a question Entered in the
 *  prompt line, or a suggestion pressed (`pointer`: by a pointer, not a key). */
export type Early = { q: string } | { chip: HTMLElement; pointer: boolean };

/** dom.ts's byPointer, here so the first script imports nothing. */
const byPointer = (e: MouseEvent) => e.detail > 0 || Boolean((e as Partial<PointerEvent>).pointerType);

let held: Early | null = null;
let holding: AbortController | null = null;

/** Marks the held question's control: a suggestion, pressed. */
function mark(h: Early | null) {
	document.querySelectorAll("#chat-suggest [data-pressed]").forEach((b) => b.removeAttribute("data-pressed"));
	if (h && "chip" in h) h.chip.setAttribute("data-pressed", "");
}

/** Holds what the shell is asked until the client takes it. Does nothing
 *  off the chat. */
export function holdEarly() {
	const form = document.getElementById("chat-form");
	const input = document.getElementById("chat-q") as HTMLInputElement | null;
	const bar = document.getElementById("chat-suggest");
	if (!form || !input || !bar) return;
	holding?.abort();
	holding = new AbortController();
	const { signal } = holding;
	const hold = (h: Early) => mark((held = h));
	form.addEventListener(
		"submit",
		(e) => {
			e.preventDefault();
			const q = input.value.trim();
			if (q) hold({ q });
		},
		{ signal },
	);
	bar.addEventListener(
		"click",
		(e) => {
			const chip = (e.target as Element).closest("button");
			if (chip) hold({ chip, pointer: byPointer(e) });
		},
		{ signal },
	);
}

/** Stops holding, and gives the client what was asked meanwhile, if anything. */
export function takeEarly(): Early | null {
	holding?.abort();
	holding = null;
	const h = held;
	held = null;
	mark(null);
	return h;
}
