// The page's look and the session it shares (@whois/chat-protocol/session).
//
// The look is the page's theme (@whois/chat-protocol/theme: a palette and
// the prompt line's style), applied, and saved for the whole site, by
// theme-page.ts.
// set_theme (the colours, the prompt, or both) changes it two ways, both
// through here: its theme card, in the answer that ran it (`see`), and the session's
// live socket, which every page open on the session's link (`?s=<id>`)
// hears, an agent's change included. The theme card changes it a third
// way: edited in place, or a past one restored (cards/theme.ts), through
// the editor this registers, which shows the theme at once and, in a
// session, keeps it there with PUT /session/<id>/theme once the edits
// settle (EDIT_SETTLE_MS).
//
// A session is the conversation (@whois/chat-protocol/session): a page
// joins one when its address names one, or when an answer says it runs in
// one (the `session` event, first in every answer): the id goes in the
// address (replaceState), and a socket brings each change to the view and
// every turn, live (`heard`, shared.ts draws them). Opening a link reads
// the session once first: its view, and the turns kept (`replay`). The
// socket opens with the newest turn the page has whole (`after`), and its
// catch-up sends the rest. A view with a theme only paints: the visitor's
// saved theme changes when they set, edit or restore one, not when a link
// shows them someone's; a session with no theme of its own leaves the
// visitor's look alone, but for a prompt style it was given (shown over
// the visitor's own colours). An expired session is a 404: the page leaves it
// (the address loses ?s, the look goes back to the visitor's saved theme).
// `clear` leaves it too, keeping the look. Leaving one, or joining
// another, forgets the turns' numbering (shared.ts).

import type { AskEvent } from "@whois/chat-protocol/events";
import type { ThemeData } from "@whois/chat-protocol/cards/theme";
import { loadCards } from "./card-layer";
import { AFTER_PARAM, SESSION_PARAM, parseSessionId, parseSessionMessage, type SessionTurn, type SessionView, type TurnMessage } from "@whois/chat-protocol/session";
import { sameTheme, type Theme } from "@whois/chat-protocol/theme";
import { applyTheme, mountTheme, setEditor, showSaved, showView, themeOnPage } from "./theme-page";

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
	/** Leaves the session (clear, or it expired): no ?s, and the
	 *  visitor's saved theme (else paper). */
	leave(): void;
	/** Sees an answer's event: a session event joins it, a theme card puts
	 *  its theme on. */
	see(e: AskEvent): void;
}

/** What the session's conversation goes to (shared.ts): the turns kept,
 *  on opening a link; each turn message from the socket; and the newest
 *  turn the page has whole, for the socket's catch-up. */
export interface Turns {
	replay(turns: SessionTurn[]): void;
	heard(m: TurnMessage): void;
	after(): number;
	/** The page left its session, or joined another: turn numbers start
	 *  over. */
	forget(): void;
}

/** The page's look, on the Worker at `base`. `signal`: the page is gone;
 *  `moved` hears each session the page joins or leaves (null); `turns`,
 *  the conversation. */
export function look(base: string, signal: AbortSignal, moved?: (id: string | null) => void, turns?: Turns): Look {
	let id = sessionInAddress();
	// What shows now: the saved theme, or this link's view as the tab kept it.
	mountTheme(id);
	let socket: WebSocket | undefined;
	let tries = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	// The newest card edit not yet kept by the session: while there is
	// one, a view heard that isn't it (an echo of an older edit, or the
	// answer to one) doesn't undo it on the page. Edits go one request at
	// a time (`flying`), so they land in order; one made meanwhile waits
	// (`again`) and goes when the request in flight is answered.
	let pending: Theme | null = null;
	let settle: ReturnType<typeof setTimeout> | undefined;
	let flying = false;
	let again = false;

	const show = (v: SessionView) => {
		// A session with a prompt but no theme: the page's own colours, its prompt.
		const t = v.view.theme ?? (v.view.prompt ? { ...themeOnPage(), prompt: v.view.prompt } : undefined);
		if (!t || (pending && !sameTheme(pending, t))) return;
		if (id) showView(t, id);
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

	/** Reads the view and the turns, then listens. A 404: the session is
	 *  gone. */
	async function follow(sid: string) {
		if (!base) return;
		try {
			const res = await fetch(`${base}/session/${sid}`, { signal, cache: "no-store" });
			if (sid !== id) return;
			if (res.status === 404) return leave();
			if (!res.ok) return;
			const v = parseSessionMessage(await res.json());
			if (v?.type === "view") {
				show(v);
				if (v.turns) turns?.replay(v.turns);
			}
		} catch {
			return;
		}
		listen(sid);
	}

	function listen(sid: string) {
		if (signal.aborted || sid !== id || typeof WebSocket === "undefined") return;
		let ws: WebSocket;
		try {
			ws = new WebSocket(`${base.replace(/^http/, "ws")}/session/${sid}/live?${AFTER_PARAM}=${turns?.after() ?? 0}`);
		} catch {
			return;
		}
		socket = ws;
		ws.addEventListener("open", () => (tries = 0));
		ws.addEventListener("message", (m) => {
			try {
				const v = parseSessionMessage(JSON.parse(String(m.data)));
				if (!v || sid !== id) return;
				if (v.type === "view") show(v);
				else turns?.heard(v);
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
		turns?.forget();
		pending = null;
		again = false;
		clearTimeout(settle);
		close();
		address(null);
		showSaved();
	}

	/** A card's edit: on the page now; in a session, kept there once the
	 *  edits settle. */
	function edit(t: Theme) {
		applyTheme(t);
		if (!id || !base) return;
		const sid = id;
		pending = t;
		clearTimeout(settle);
		settle = setTimeout(() => void keep(sid), EDIT_SETTLE_MS);
	}

	/** PUT /session/<id>/theme with the newest edit, one at a time: the
	 *  Worker answers the view it kept (the same theme: the card fixed its
	 *  contrast already). An edit made while one is in flight goes after
	 *  it. A 404: the session is gone, so the page leaves it. */
	async function keep(sid: string) {
		if (flying) return void (again = true);
		const t = pending;
		if (!t || sid !== id) return;
		flying = true;
		let v: SessionView | null = null;
		try {
			const res = await fetch(`${base}/session/${sid}/theme`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(t), signal, cache: "no-store" });
			if (res.status === 404 && sid === id) {
				flying = false;
				return leave();
			}
			if (res.ok) {
				const m = parseSessionMessage(await res.json());
				if (m?.type === "view") v = m;
			}
		} catch {
			// unreachable: the page keeps it; the session doesn't
		}
		flying = false;
		if (sid !== id) return;
		if (pending !== t) {
			// A newer edit: send it now if its wait ran out meanwhile.
			if (again) {
				again = false;
				void keep(sid);
			}
			return;
		}
		again = false;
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
		turns?.forget();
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
			else if (e.type === "widget" && e.kind === "theme" && e.v === 2 && e.status === "ready")
				// Read by the card layer's schema: once it's in (at once, after
				// the first idle moment).
				void loadCards().then(({ widgetData }) => {
					const d = widgetData<ThemeData>(e);
					if (!d || signal.aborted) return;
					// The answer's theme wins over an edit not yet kept.
					pending = null;
					again = false;
					clearTimeout(settle);
					// Without a session, the tool knew only the half it changed:
					// the page keeps its own other half.
					const now = themeOnPage();
					applyTheme(d.only === "prompt" ? { ...now, prompt: d.theme.prompt } : d.only === "palette" ? { ...d.theme, prompt: now.prompt } : d.theme);
				}, () => {});
		},
	};
}
