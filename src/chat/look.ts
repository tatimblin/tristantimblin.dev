// The page's look and the session it shares (@whois/chat-protocol/session).
//
// The look is the page's theme (@whois/chat-protocol/theme: a palette and
// the prompt line's style), applied and kept for the tab by theme-page.ts.
// set_theme and configure_prompt change it two ways, both through here:
// their theme card, in the answer that ran them (`see`), and the session's
// live socket, which every page open on the session's link (`?s=<id>`)
// hears, an agent's change included. The theme card changes it a third
// way: edited in place, or a past one restored (cards/theme.ts), through
// the editor this registers, which shows the theme at once and, in a
// session, keeps it there with PUT /session/<id>/theme once the edits
// settle (EDIT_SETTLE_MS).
//
// A page joins a session when its address names one, or when an answer
// says it ran in one (the `session` event): the id goes in the address
// (replaceState), the view is read once, and a socket brings each change.
// An expired session is a 404: the page leaves it (the address loses ?s,
// the look goes back to paper). `clear` leaves it too.

import { widgetData, type AskEvent } from "@whois/chat-protocol/events";
import type { ThemeData } from "@whois/chat-protocol/cards/theme";
import { SESSION_PARAM, parseSessionId, parseSessionMessage, type SessionView } from "@whois/chat-protocol/session";
import { DEFAULT_THEME, sameTheme, type Theme } from "@whois/chat-protocol/theme";
import { applyTheme, setEditor } from "./theme-page";

export { THEME_KEY, themeOnPage } from "./theme-page";

/** How long a card's edits settle before they go to the session: a run of
 *  them (a hex typed, then another) is one request. */
export const EDIT_SETTLE_MS = 300;

/** The session the address names, if it's an id. */
export const sessionInAddress = (href = location.href): string | null => parseSessionId(new URL(href).searchParams.get(SESSION_PARAM));

/** The address with ?s set to `id`, or without it (null). */
export function withSession(href: string, id: string | null): string {
	const u = new URL(href);
	if (id) u.searchParams.set(SESSION_PARAM, id);
	else u.searchParams.delete(SESSION_PARAM);
	return u.pathname + u.search + u.hash;
}

/** Waits between tries to reopen a dropped socket, then gives up. */
const RETRY_MS = [1_000, 3_000, 10_000, 30_000];

export interface Look {
	/** The session this page is in, if any: sent with each question. */
	session(): string | null;
	/** Joins `id` (an answer ran in it): into the address, then listened to. */
	join(id: string): void;
	/** Leaves the session (clear, or it expired): paper, the default
	 *  prompt, no ?s. */
	leave(): void;
	/** Sees an answer's event: a session event joins it, a theme card puts
	 *  its theme on. */
	see(e: AskEvent): void;
}

/** The page's look, on the Worker at `base`. `signal`: the page is gone;
 *  `moved` hears each session the page joins or leaves (null). */
export function look(base: string, signal: AbortSignal, moved?: (id: string | null) => void): Look {
	let id = sessionInAddress();
	let socket: WebSocket | undefined;
	let tries = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	// A card's edit on its way to the session: a view heard before it lands
	// (an echo of an older one) doesn't undo it on the page.
	let pending: Theme | null = null;
	let settle: ReturnType<typeof setTimeout> | undefined;

	const show = (v: SessionView) => {
		if (pending && !sameTheme(pending, v.view.theme)) return;
		applyTheme(v.view.theme);
	};
	const close = () => {
		clearTimeout(timer);
		const s = socket;
		socket = undefined;
		s?.close(1000);
	};
	const address = (next: string | null) => {
		moved?.(next);
		const href = withSession(location.href, next);
		if (href !== location.pathname + location.search + location.hash) history.replaceState(history.state, "", href);
	};

	/** Reads the view, then listens. A 404: the session is gone. */
	async function follow(sid: string) {
		if (!base) return;
		try {
			const res = await fetch(`${base}/session/${sid}`, { signal, cache: "no-store" });
			if (sid !== id) return;
			if (res.status === 404) return leave();
			if (!res.ok) return;
			const v = parseSessionMessage(await res.json());
			if (v) show(v);
		} catch {
			return;
		}
		listen(sid);
	}

	function listen(sid: string) {
		if (signal.aborted || sid !== id || typeof WebSocket === "undefined") return;
		let ws: WebSocket;
		try {
			ws = new WebSocket(`${base.replace(/^http/, "ws")}/session/${sid}/live`);
		} catch {
			return;
		}
		socket = ws;
		ws.addEventListener("open", () => (tries = 0));
		ws.addEventListener("message", (m) => {
			try {
				const v = parseSessionMessage(JSON.parse(String(m.data)));
				if (v && sid === id) show(v);
			} catch {
				// not ours
			}
		});
		ws.addEventListener("close", (e) => {
			if (socket !== ws) return;
			socket = undefined;
			if (signal.aborted || sid !== id) return;
			if (e.reason === "expired") return leave();
			const wait = RETRY_MS[tries++];
			if (wait !== undefined) timer = setTimeout(() => void follow(sid), wait);
		});
	}

	function leave() {
		id = null;
		pending = null;
		clearTimeout(settle);
		close();
		address(null);
		applyTheme(DEFAULT_THEME);
	}

	/** A card's edit: on the page now; in a session, kept there once the
	 *  edits settle. */
	function edit(t: Theme) {
		applyTheme(t);
		if (!id || !base) return;
		const sid = id;
		pending = t;
		clearTimeout(settle);
		settle = setTimeout(() => void keep(sid, t), EDIT_SETTLE_MS);
	}

	/** PUT /session/<id>/theme: the Worker answers the view it kept (the
	 *  same theme: the card fixed its contrast already). A 404: the
	 *  session is gone, so the page leaves it. */
	async function keep(sid: string, t: Theme) {
		let v: SessionView | null = null;
		try {
			const res = await fetch(`${base}/session/${sid}/theme`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(t), signal, cache: "no-store" });
			if (sid !== id) return;
			if (res.status === 404) return leave();
			if (res.ok) v = parseSessionMessage(await res.json());
		} catch {
			// unreachable: the page keeps it; the session doesn't
		}
		if (pending !== t) return;
		pending = null;
		if (v) show(v);
	}

	const unedit = setEditor(edit);
	signal.addEventListener(
		"abort",
		() => {
			close();
			clearTimeout(settle);
			unedit();
		},
		{ once: true },
	);
	moved?.(id);
	if (id) void follow(id);

	function join(next: string) {
		if (next === id || !parseSessionId(next)) return;
		close();
		id = next;
		tries = 0;
		address(next);
		listen(next);
	}

	return {
		session: () => id,
		join,
		leave,
		see(e) {
			if (e.type === "session") join(e.session);
			else if (e.type === "widget" && e.kind === "theme" && e.v === 2 && e.status === "ready") {
				const d = widgetData<ThemeData>(e);
				if (d) {
					// The answer's theme wins over an edit not yet kept.
					pending = null;
					clearTimeout(settle);
					applyTheme(d.theme);
				}
			}
		},
	};
}
