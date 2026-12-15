// The page's look and the session it shares (@whois/chat-protocol/session).
//
// The look is data-preset on <html> (paper, night, sky, matcha:
// theme/design-system/src/tokens/presets.css) and the prompt line's
// data-p10k-* (chat.css), each kept for the tab in sessionStorage so the
// next chat page paints in it at once (ChatPreset). set_theme and
// configure_prompt change them two ways, both through here: their cards, in
// the answer that ran them (`see`), and the session's live socket, which
// every page open on the session's link (`?s=<id>`) hears, an agent's change
// included.
//
// A page joins a session when its address names one, or when an answer
// says it ran in one (the `session` event): the id goes in the address
// (replaceState), the view is read once, and a socket brings each change.
// An expired session is a 404: the page leaves it (the address loses ?s,
// the look goes back to paper). `clear` leaves it too.

import { widgetData, type AskEvent } from "@whois/chat-protocol/events";
import type { ThemeData } from "@whois/chat-protocol/cards/theme";
import type { PromptData } from "@whois/chat-protocol/cards/prompt";
import { xterm256 } from "@whois/chat-protocol/p10k";
import {
	DEFAULT_PRESET,
	DEFAULT_PROMPT,
	PromptConfig,
	SESSION_PARAM,
	parseSessionId,
	parseSessionMessage,
	type Preset,
	type SessionView,
} from "@whois/chat-protocol/session";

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

/** Where the tab's prompt line is kept between chat pages: its config and
 *  the accent's colour, so ChatPreset needs no xterm table. */
export const PROMPT_KEY = "chat-p10k";

/** The prompt line's config as <html> attributes: data-p10k-style, -lines,
 *  -transient (on, off) and -accent (the xterm index, with its colour as
 *  --p10k-accent; absent for the theme's own). */
export function promptAttributes(c: PromptConfig): { attrs: Record<string, string | null>; hex: string | null } {
	const hex = c.accent === null ? null : xterm256(c.accent);
	return {
		attrs: { "data-p10k-style": c.style, "data-p10k-lines": String(c.lines), "data-p10k-transient": c.transient ? "on" : "off", "data-p10k-accent": c.accent === null ? null : String(c.accent) },
		hex,
	};
}

/** Puts the prompt line in `c`, and keeps it for the tab. */
export function applyPrompt(c: PromptConfig) {
	const html = document.documentElement;
	const { attrs, hex } = promptAttributes(c);
	for (const [k, v] of Object.entries(attrs)) {
		if (v === null) html.removeAttribute(k);
		else html.setAttribute(k, v);
	}
	if (hex) html.style.setProperty("--p10k-accent", hex);
	else html.style.removeProperty("--p10k-accent");
	try {
		sessionStorage.setItem(PROMPT_KEY, JSON.stringify({ attrs, hex }));
	} catch {
		// storage off: the page still shows it
	}
}

/** The prompt line's config as the page shows it. */
export function promptOnPage(): PromptConfig {
	const d = document.documentElement.dataset;
	const r = PromptConfig.safeParse({
		style: d.p10kStyle,
		lines: d.p10kLines ? Number(d.p10kLines) : undefined,
		transient: d.p10kTransient ? d.p10kTransient === "on" : undefined,
		accent: d.p10kAccent ? Number(d.p10kAccent) : null,
	});
	return r.success ? r.data : DEFAULT_PROMPT;
}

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
	 *  its preset on, a prompt card its config. */
	see(e: AskEvent): void;
}

/** The page's look, on the Worker at `base`. `signal`: the page is gone;
 *  `moved` hears each session the page joins or leaves (null). */
export function look(base: string, signal: AbortSignal, moved?: (id: string | null) => void): Look {
	let id = sessionInAddress();
	let socket: WebSocket | undefined;
	let tries = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const show = (v: SessionView) => {
		applyPreset(v.view.theme);
		applyPrompt(v.view.prompt);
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
		close();
		address(null);
		applyPreset(DEFAULT_PRESET);
		applyPrompt(DEFAULT_PROMPT);
	}

	signal.addEventListener("abort", close, { once: true });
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
			else if (e.type === "widget" && e.v === 1 && e.status === "ready") {
				if (e.kind === "theme") {
					const d = widgetData<ThemeData>(e);
					if (d) applyPreset(d.preset);
				} else if (e.kind === "prompt") {
					const d = widgetData<PromptData>(e);
					if (d) applyPrompt(d);
				}
			}
		},
	};
}
