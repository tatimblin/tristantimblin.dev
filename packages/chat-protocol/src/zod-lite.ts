// zod-lite: the page's zod/mini. The protocol's schemas (events, the
// session's messages, the theme, the cards the page draws) are written once,
// in zod/mini, and the Worker checks with zod itself. The page's build
// resolves `zod/mini` to this file instead (astro.config.ts, the client
// only), so the same schemas run on about 1 KB gzipped rather than zod's
// ~7 KB.
//
// It answers what zod answers for every schema the page parses: the same
// accept or refuse, and the same data out (unknown keys stripped, defaults
// filled in, transforms run, `trim` applied). zod-lite.test.ts holds it to
// that, running the fixtures and thousands of mutations of them through
// both. What it leaves out: zod's issues (a refusal is `{ success: false }`
// with a bare error; the page only asks whether data fits), async, and
// every part of zod/mini no protocol schema uses. A schema that reaches
// for one fails the page's build (astro.config.ts turns Vite's warning
// about the missing export into an error), not quietly.
//
// Each factory is pure (the annotation tells the bundler so), so a schema
// nothing reads is left out of the page's scripts, as with zod.

/* eslint-disable @typescript-eslint/no-explicit-any */

/** What a run answers when the value doesn't fit. */
const NO: unique symbol = Symbol();
type Run = (v: any) => any;
type Shape = Record<string, Schema>;

interface Schema {
	r: Run;
	/** An object's fields, for extend and omit. */
	shape?: Shape;
	/** An object refuses keys it doesn't know. */
	strict?: boolean;
	/** Checks are functions, or a schema used as one (`z.int()`). */
	check(...checks: (Run | Schema)[]): Schema;
	safeParse(v: unknown): { success: true; data: any } | { success: false; error: Error };
	parse(v: unknown): any;
}

/* @__NO_SIDE_EFFECTS__ */
function schema(r: Run, shape?: Shape, strict?: boolean): Schema {
	return {
		r,
		shape,
		strict,
		// Checks run in order on what the type read, each on the last one's
		// value (`trim` changes it); the first that refuses ends the run. (An
		// object with checks can't be extended, as in zod: no shape.)
		check: (...checks) =>
			schema((v) => {
				let x = r(v);
				for (const c of checks) if (x !== NO) x = typeof c === "function" ? c(x) : c.r(x);
				return x;
			}),
		safeParse(v) {
			const data = r(v);
			return data === NO ? { success: false, error: new Error("invalid") } : { success: true, data };
		},
		parse(v) {
			const data = r(v);
			if (data === NO) throw new Error("invalid");
			return data;
		},
	};
}

const is = (test: (v: any) => unknown): Run => (v) => (test(v) ? v : NO);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
/** zod's plain object, for a record: not a Date, a Map, a boxed number. */
const isPlain = (v: unknown): v is Record<string, unknown> => {
	if (!isObject(v)) return false;
	const ctor = v.constructor;
	return typeof ctor !== "function" || (isObject(ctor.prototype) && own(ctor.prototype, "isPrototypeOf"));
};

// ---- types ------------------------------------------------------------------

/* @__NO_SIDE_EFFECTS__ */
export function string() {
	return schema(is((v) => typeof v === "string"));
}
/** Finite: zod refuses NaN and the infinities. */
/* @__NO_SIDE_EFFECTS__ */
export function number() {
	return schema(is(Number.isFinite));
}
/** A safe integer, as zod's `int`. */
/* @__NO_SIDE_EFFECTS__ */
export function int() {
	return schema(is(Number.isSafeInteger));
}
/* @__NO_SIDE_EFFECTS__ */
export function boolean() {
	return schema(is((v) => typeof v === "boolean"));
}
/* @__NO_SIDE_EFFECTS__ */
export function unknown() {
	return schema((v) => v);
}
/* @__NO_SIDE_EFFECTS__ */
export function literal(value: unknown) {
	const values = new Set(Array.isArray(value) ? value : [value]);
	return schema(is((v) => values.has(v)));
}
/* @__NO_SIDE_EFFECTS__ */
function _enum(values: readonly unknown[]) {
	return literal(values);
}
export { _enum as enum };

/* @__NO_SIDE_EFFECTS__ */
export function optional(s: Schema) {
	return schema((v) => (v === undefined ? v : s.r(v)));
}
/* @__NO_SIDE_EFFECTS__ */
export function _default(s: Schema, value: unknown) {
	return schema((v) => (v === undefined ? (typeof value === "function" ? value() : value) : s.r(v)));
}
/* @__NO_SIDE_EFFECTS__ */
export function pipe(a: Schema, b: Schema) {
	return schema((v) => {
		const x = a.r(v);
		return x === NO ? NO : b.r(x);
	});
}
/* @__NO_SIDE_EFFECTS__ */
export function transform(fn: (v: any) => unknown) {
	return schema((v) => fn(v));
}

/** The first option that reads it. */
/* @__NO_SIDE_EFFECTS__ */
export function union(options: Schema[]) {
	return schema((v) => {
		for (const o of options) {
			const x = o.r(v);
			if (x !== NO) return x;
		}
		return NO;
	});
}
/** A union keyed by one field. Each option's key is a distinct literal
 *  (zod refuses to build one that isn't), so the first option that reads
 *  the value is the one its key picks. */
/* @__NO_SIDE_EFFECTS__ */
export function discriminatedUnion(_key: string, options: Schema[]) {
	return union(options);
}

/* @__NO_SIDE_EFFECTS__ */
export function array(item: Schema) {
	return schema((v) => {
		if (!Array.isArray(v)) return NO;
		const out = [];
		for (const x of v) {
			const y = item.r(x);
			if (y === NO) return NO;
			out.push(y);
		}
		return out;
	});
}
/** Exactly as many items as `items`, each read by its own. */
/* @__NO_SIDE_EFFECTS__ */
export function tuple(items: Schema[]) {
	return schema((v) => {
		if (!Array.isArray(v) || v.length !== items.length) return NO;
		const out = [];
		for (let i = 0; i < items.length; i++) {
			const y = items[i]!.r(v[i]);
			if (y === NO) return NO;
			out.push(y);
		}
		return out;
	});
}

/** An object: its fields read, the rest dropped (`strict`: refused). A field
 *  that reads as undefined is kept only when the input has the key, as in zod. */
/* @__NO_SIDE_EFFECTS__ */
export function object(shape: Shape, strict?: boolean) {
	return schema(
		(v) => {
			if (!isObject(v)) return NO;
			if (strict) for (const k in v) if (!own(shape, k)) return NO;
			const out: Record<string, unknown> = {};
			for (const k in shape) {
				const x = shape[k]!.r(v[k]);
				if (x === NO) return NO;
				if (x !== undefined || k in v) out[k] = x;
			}
			return out;
		},
		shape,
		strict,
	);
}
/* @__NO_SIDE_EFFECTS__ */
export function strictObject(shape: Shape) {
	return object(shape, true);
}
/** Its keys each read by `key`, its values by `value`; a `__proto__` key
 *  skipped, as zod does. */
/* @__NO_SIDE_EFFECTS__ */
export function record(key: Schema, value: Schema) {
	return schema((v) => {
		if (!isPlain(v)) return NO;
		const out: Record<string, unknown> = {};
		for (const k of Object.keys(v)) {
			if (k === "__proto__") continue;
			const kk = key.r(k);
			const x = value.r(v[k]);
			if (kk === NO || x === NO) return NO;
			out[kk] = x;
		}
		return out;
	});
}

const shapeOf = (s: Schema) => {
	if (!s.shape) throw new Error("zod-lite: extend or omit needs an object without checks");
	return s.shape;
};
/* @__NO_SIDE_EFFECTS__ */
export function extend(s: Schema, shape: Shape) {
	return object({ ...shapeOf(s), ...shape }, s.strict);
}
/* @__NO_SIDE_EFFECTS__ */
export function omit(s: Schema, mask: Record<string, true>) {
	const shape = { ...shapeOf(s) };
	for (const k in mask) delete shape[k];
	return object(shape, s.strict);
}

// ---- checks -----------------------------------------------------------------

/* @__NO_SIDE_EFFECTS__ */
export function minLength(n: number) {
	return is((v) => v.length >= n);
}
/* @__NO_SIDE_EFFECTS__ */
export function maxLength(n: number) {
	return is((v) => v.length <= n);
}
/* @__NO_SIDE_EFFECTS__ */
export function regex(re: RegExp) {
	return is((v) => {
		re.lastIndex = 0;
		return re.test(v);
	});
}
/* @__NO_SIDE_EFFECTS__ */
export function trim(): Run {
	return (v) => v.trim();
}
/* @__NO_SIDE_EFFECTS__ */
export function refine(fn: (v: any) => unknown) {
	return is(fn);
}
/* @__NO_SIDE_EFFECTS__ */
export function gte(n: number) {
	return is((v) => v >= n);
}
/* @__NO_SIDE_EFFECTS__ */
export function lte(n: number) {
	return is((v) => v <= n);
}
export { gte as minimum, lte as maximum };
/* @__NO_SIDE_EFFECTS__ */
export function positive() {
	return is((v) => v > 0);
}
/* @__NO_SIDE_EFFECTS__ */
export function nonnegative() {
	return gte(0);
}
