// The live prompt's first line, as Powerlevel10k's lean prompt draws it:
// who and where on the left (and the session's link, as a git prompt
// shows the branch), then, on the right, how the last answer went (✔ or
// ✘), how long it took, and the time. Text only: the line is aria-hidden,
// the status region says each answer.

/** "0.4s" under ten seconds, "12s" from there. */
export function tookText(ms: number): string {
	const s = Math.max(0, ms) / 1000;
	return s < 10 ? `${s.toFixed(1)}s` : `${Math.round(s)}s`;
}

/** "17:12", 24-hour, the visitor's own clock. */
export const clockText = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The session's segment: "⎇ " and the id's first characters. */
export const sessionText = (id: string) => `⎇ ${id.slice(0, 4)}`;

export interface StatusLine {
	/** An answer ended, `ok` or not, `ms` after it was asked. */
	ended(ok: boolean, ms: number): void;
	/** The page's session, or none. */
	session(id: string | null): void;
}

export function statusLine(form: HTMLElement, now: () => Date = () => new Date()): StatusLine {
	const seg = (name: string) => form.querySelector<HTMLElement>(`[data-seg-${name}]`);
	const ok = seg("ok");
	const took = seg("took");
	const clock = seg("clock");
	const sessionSeg = seg("session");
	const set = (el: HTMLElement | null, text: string | null) => {
		if (!el) return;
		el.hidden = text === null;
		el.textContent = text ?? "";
	};
	set(clock, clockText(now()));
	return {
		ended(good, ms) {
			set(ok, good ? "✔" : "✘");
			ok?.classList.toggle("is-failed", !good);
			set(took, tookText(ms));
			set(clock, clockText(now()));
		},
		session: (id) => set(sessionSeg, id ? sessionText(id) : null),
	};
}
