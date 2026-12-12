// RFC 6902 JSON Patch, for `widget-patch` (events.ts): a live widget's data
// changed by a few operations instead of sent whole. Pure: the document is
// copied, never changed, and a patch that can't apply (a bad path, a failed
// `test`) returns null rather than half applying.

import type { z } from "zod";
import type { PatchOp } from "./events";

type Op = z.infer<typeof PatchOp>;

/** RFC 6901: "/items/0/value" → ["items", "0", "value"]. */
function pointer(path: string): string[] | null {
	if (path === "") return [];
	if (!path.startsWith("/")) return null;
	return path
		.slice(1)
		.split("/")
		.map((t) => t.replace(/~1/g, "/").replace(/~0/g, "~"));
}

/** Keys that would reach a prototype rather than the data. */
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** An array index for `key`: a number in range (`max` included for add), or
 *  `-` (the end) when `dash` allows it. */
function index(arr: unknown[], key: string, max: number, dash: boolean): number | null {
	if (key === "-" && dash) return arr.length;
	if (!/^(0|[1-9][0-9]*)$/.test(key)) return null;
	const i = Number(key);
	return i <= max ? i : null;
}

function get(doc: unknown, path: string[]): { found: boolean; value?: unknown } {
	let cur = doc;
	for (const key of path) {
		if (Array.isArray(cur)) {
			const i = index(cur, key, cur.length - 1, false);
			if (i === null) return { found: false };
			cur = cur[i];
		} else if (isObject(cur) && !UNSAFE.has(key) && Object.hasOwn(cur, key)) cur = cur[key];
		else return { found: false };
	}
	return { found: true, value: cur };
}

/** The parent of a path and its last key, or null. */
function parent(doc: unknown, path: string[]): { node: unknown; key: string } | null {
	if (!path.length) return null;
	const p = get(doc, path.slice(0, -1));
	return p.found ? { node: p.value, key: path[path.length - 1]! } : null;
}

function remove(doc: unknown, path: string[]): { ok: boolean; doc: unknown; value?: unknown } {
	const p = parent(doc, path);
	if (!p) return { ok: false, doc };
	if (Array.isArray(p.node)) {
		const i = index(p.node, p.key, p.node.length - 1, false);
		if (i === null) return { ok: false, doc };
		return { ok: true, doc, value: p.node.splice(i, 1)[0] };
	}
	if (isObject(p.node) && !UNSAFE.has(p.key) && Object.hasOwn(p.node, p.key)) {
		const value = p.node[p.key];
		delete p.node[p.key];
		return { ok: true, doc, value };
	}
	return { ok: false, doc };
}

function add(doc: unknown, path: string[], value: unknown): { ok: boolean; doc: unknown } {
	if (!path.length) return { ok: true, doc: value };
	const p = parent(doc, path);
	if (!p) return { ok: false, doc };
	if (Array.isArray(p.node)) {
		const i = index(p.node, p.key, p.node.length, true);
		if (i === null) return { ok: false, doc };
		p.node.splice(i, 0, value);
		return { ok: true, doc };
	}
	if (isObject(p.node) && !UNSAFE.has(p.key)) {
		p.node[p.key] = value;
		return { ok: true, doc };
	}
	return { ok: false, doc };
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** `doc` with `ops` applied in order, or null when one can't apply. */
export function applyPatch(doc: unknown, ops: readonly Op[]): unknown | null {
	// A deep copy: data is JSON, and the original stays as it was.
	let out: unknown = doc === undefined ? undefined : JSON.parse(JSON.stringify(doc));
	for (const op of ops) {
		const path = pointer(op.path);
		if (!path) return null;
		let r: { ok: boolean; doc: unknown };
		switch (op.op) {
			case "add":
				r = add(out, path, structuredClone(op.value));
				break;
			case "remove":
				r = remove(out, path);
				break;
			case "replace":
				if (!get(out, path).found) return null;
				r = path.length ? add(remove(out, path).doc, path, structuredClone(op.value)) : { ok: true, doc: structuredClone(op.value) };
				break;
			case "test": {
				const g = get(out, path);
				r = { ok: g.found && equal(g.value, op.value), doc: out };
				break;
			}
			case "move":
			case "copy": {
				const from = pointer(op.from);
				if (!from) return null;
				// Moving a node into its own child is undefined.
				if (op.op === "move" && path.length > from.length && from.every((k, i) => path[i] === k)) return null;
				const g = get(out, from);
				if (!g.found) return null;
				const value = structuredClone(g.value);
				const base = op.op === "move" ? remove(out, from) : { ok: true, doc: out };
				r = base.ok ? add(base.doc, path, value) : base;
				break;
			}
		}
		if (!r.ok) return null;
		out = r.doc;
	}
	return out;
}
