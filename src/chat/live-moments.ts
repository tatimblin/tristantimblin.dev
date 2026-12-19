// The site's moments as the Worker pushes them (worker/src/live/do.ts): one
// WebSocket to <ask URL>/live, opened when moments.ts starts watching. It
// sends every moment alive now at once, then each new one, each with its
// time left by the Worker's clock; the page counts that down on its own. A
// socket that closes is tried again after RETRY_MS, then left.

import { isSingle, MOMENTS, type MomentKind } from "@whois/chat-protocol/moments";
import { parseEvent, type WidgetEvent } from "@whois/chat-protocol/events";

/** Waits before each try again after the socket closes. */
const RETRY_MS = [1_000, 5_000, 30_000];

/** A pushed moment: its card as a widget event, and when it's over
 *  (performance.now()). */
export interface PushedMoment {
	kind: MomentKind;
	key: string;
	at: number;
	until: number;
	widget: WidgetEvent;
}

export interface LiveMomentsOptions {
	/** <ask URL>/live as ws(s):; null opens nothing. */
	url: string | null;
	signal: AbortSignal;
	now?: () => number;
	connect?: (url: string) => WebSocket;
}

/** One message's moments, the ones this page knows how to post. */
export function readMoments(raw: unknown, now: number): PushedMoment[] {
	const list = (raw as { moments?: unknown })?.moments;
	if (!Array.isArray(list)) return [];
	return list.flatMap((m: Record<string, unknown>) => {
		if (!m || !Object.hasOwn(MOMENTS, m.kind as string) || typeof m.key !== "string" || typeof m.at !== "number" || typeof m.leftMs !== "number") return [];
		const widget = parseEvent({ ...(m.widget as object), type: "widget", id: `m-${m.key}`, tool: `m-${m.key}-c`, status: "ready" });
		if (widget?.type !== "widget") return [];
		return [{ kind: m.kind as MomentKind, key: m.key, at: m.at, until: now + m.leftMs, widget }];
	});
}

export function liveMoments(o: LiveMomentsOptions) {
	const now = o.now ?? (() => performance.now());
	const connect = o.connect ?? ((url: string) => new WebSocket(url));
	const known = new Map<string, PushedMoment>();
	let heard = false;
	let tries = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let ws: WebSocket | undefined;

	const open = () => {
		if (!o.url || ws || o.signal.aborted) return;
		try {
			ws = connect(o.url);
		} catch {
			heard = true;
			return;
		}
		const s = ws;
		s.addEventListener("message", (e) => {
			heard = true;
			tries = 0;
			try {
				for (const m of readMoments(JSON.parse(String(e.data)), now())) {
					// A single kind's new one (a newer release) replaces its older one.
					if (isSingle(m.kind)) for (const [k, x] of known) if (x.kind === m.kind && k !== m.key) known.delete(k);
					known.set(m.key, m);
				}
			} catch {
				// not ours
			}
		});
		s.addEventListener("close", () => {
			heard = true;
			if (ws !== s) return;
			ws = undefined;
			const wait = RETRY_MS[tries++];
			if (wait !== undefined && !o.signal.aborted) timer = setTimeout(open, wait);
		});
	};
	o.signal.addEventListener(
		"abort",
		() => {
			clearTimeout(timer);
			ws?.close();
			ws = undefined;
		},
		{ once: true },
	);

	return {
		open,
		/** The moments alive now. */
		alive: () => [...known.values()].filter((m) => m.until > now()),
		/** It has answered, or given up. */
		settled: () => heard || !o.url,
	};
}
