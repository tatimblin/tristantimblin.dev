// Every kind in CARDS held to the same rules, from its fixtures: both
// parse, its text is written and pinned, `make` and `checkEvent` agree, and
// its schema refuses what no card may carry. A kind's own rules are in
// cards.test.ts.

import { describe, expect, test } from "bun:test";
import { checkEvent, type WidgetEvent } from "../events";
import { CARDS } from ".";
import { FIXTURES } from "./fixtures";

const fixtures: Record<string, { full: unknown; minimal: unknown }> = FIXTURES;

test("every kind in CARDS has fixtures, and every fixture a kind", () => {
	expect(Object.keys(fixtures).sort()).toEqual([...CARDS.keys()].sort());
});

/** Every https link in `v`, as a path of keys, for swapping one out. */
function links(v: unknown, at: (string | number)[] = []): (string | number)[][] {
	if (typeof v === "string") return v.startsWith("https://") ? [at] : [];
	if (Array.isArray(v)) return v.flatMap((x, i) => links(x, [...at, i]));
	if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => links(x, [...at, k]));
	return [];
}
function withValue(v: unknown, path: (string | number)[], to: unknown): unknown {
	if (!path.length) return to;
	const [k, ...rest] = path;
	const copy: any = Array.isArray(v) ? [...v] : { ...(v as object) };
	copy[k!] = withValue(copy[k!], rest, to);
	return copy;
}

for (const [key, card] of CARDS) {
	const fx = fixtures[key];
	if (!fx) continue; // the test above fails for it
	const ok = (d: unknown) => card.schema.safeParse(d).success;

	describe(key, () => {
		test("full and minimal parse", () => {
			expect(card.schema.parse(fx.full)).toEqual(fx.full as any);
			expect(ok(fx.minimal)).toBe(true);
		});

		test("minimal is minimal: without any one of its fields it doesn't parse", () => {
			for (const k of Object.keys(fx.minimal as object)) {
				const { [k]: _, ...rest } = fx.minimal as Record<string, unknown>;
				expect(ok(rest), k).toBe(false);
			}
		});

		test("text: written, deterministic, pinned", () => {
			for (const d of [fx.full, fx.minimal]) {
				const t = card.text(card.schema.parse(d));
				expect(t.trim().length).toBeGreaterThan(0);
				expect(card.text(card.schema.parse(d))).toBe(t);
				expect(t).toMatchSnapshot();
			}
		});

		test("make writes its text; checkEvent reads it, and refuses data that doesn't fit", () => {
			for (const d of [fx.full, fx.minimal]) {
				const w = card.make(card.schema.parse(d));
				expect(w).toEqual({ kind: card.kind, v: card.v, data: card.schema.parse(d), text: card.text(card.schema.parse(d)) });
				const e: WidgetEvent = { type: "widget", id: "w1", status: "ready", ...w };
				expect(checkEvent(e)).toEqual(e);
			}
			expect(() => checkEvent({ type: "widget", id: "w1", status: "ready", kind: card.kind, v: card.v, data: {}, text: "x" })).toThrow();
		});

		test("links are https only", () => {
			const paths = links(fx.full);
			for (const p of paths) {
				const url = String(p.reduce<any>((o, k) => o[k], fx.full));
				for (const bad of [url.replace(/^https:/, "http:"), "javascript:alert(1)"]) expect(ok(withValue(fx.full, p, bad)), p.join(".")).toBe(false);
			}
		});

		test("an unknown field never reaches the wire", () => {
			expect(card.schema.parse({ ...(fx.full as object), extra: "x" })).not.toHaveProperty("extra");
		});

		test("name, when it has one, is a styling hook, not words", () => {
			if (!("name" in (fx.full as object))) return;
			expect(ok({ ...(fx.full as object), name: "Music!" })).toBe(false);
		});
	});
}
