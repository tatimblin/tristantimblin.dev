// The page's look and the session it shares (@whois/chat-protocol/session).
//
// The look is data-preset on <html> (paper, night, sky, matcha:
// theme/design-system/src/tokens/presets.css), kept for the tab in
// sessionStorage so the next chat page paints in it at once (ChatPreset).
// set_theme changes it two ways: its card, drawn in the answer that ran it,
// and the session's live socket, which every page open on the session's
// link (`?s=<id>`) hears, an agent's change included.
//
// A page joins a session when its address names one, or when an answer
// says it ran in one (the `session` event): the id goes in the address
// (replaceState), the view is read once, and a socket brings each change.
// An expired session is a 404: the page leaves it (the address loses ?s,
// the look goes back to paper). `clear` leaves it too.

import { DEFAULT_PRESET, Preset, SESSION_PARAM, SessionId, SessionView, parseSessionMessage } from "@whois/chat-protocol/session";

/** Where the tab's look is kept between chat pages. */
export const PRESET_KEY = "chat-preset";

/** Puts the page in `preset`, and keeps it for the tab. */
export function applyPreset(preset: Preset) {
	document.documentElement.dataset.preset = preset;
	try {
		sessionStorage.setItem(PRESET_KEY, preset);
	} catch {
		// storage off: the page still shows it
	}
}

/** The session the address names, if it's an id. */
export function sessionInAddress(href = location.href): string | null {
	const raw = new URL(href).searchParams.get(SESSION_PARAM);
	return raw && SessionId.safeParse(raw).success ? raw : null;
}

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
	/** Leaves the session (clear, or it expired): paper, no ?s. */
	leave(): void;
}

/** The page's look, on the Worker at `base`. `signal`: the page is gone. */
export function look(base: string, signal: AbortSignal): Look {
	let id = sessionInAddress();
	let socket: WebSocket | undefined;
	let tries = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const show = (v: SessionView) => applyPreset(v.view.theme);
	const close = () => {
		clearTimeout(timer);
		const s = socket;
		socket = undefined;
		s?.close(1000);
	};
	const address = (next: string | null) => {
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
			const v = SessionView.safeParse(await res.json());
			if (v.success) show(v.data);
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
		close();
		address(null);
		applyPreset(DEFAULT_PRESET);
	}

	signal.addEventListener("abort", close, { once: true });
	if (id) void follow(id);

	return {
		session: () => id,
		join(next) {
			if (next === id || !SessionId.safeParse(next).success) return;
			close();
			id = next;
			tries = 0;
			address(next);
			listen(next);
		},
		leave,
	};
}

export { Preset };
