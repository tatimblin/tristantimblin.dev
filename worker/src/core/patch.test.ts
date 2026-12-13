import { describe, expect, test } from "bun:test";
import { applyPatch } from "./patch";

describe("applyPatch (RFC 6902)", () => {
	const doc = { a: 1, list: [1, 2, 3], o: { "x/y": 1, "m~n": 2 } };
	test("add, remove, replace", () => {
		expect(applyPatch(doc, [{ op: "add", path: "/b", value: 2 }])).toEqual({ ...doc, b: 2 });
		expect(applyPatch(doc, [{ op: "add", path: "/list/1", value: 9 }])).toMatchObject({ list: [1, 9, 2, 3] });
		expect(applyPatch(doc, [{ op: "add", path: "/list/-", value: 9 }])).toMatchObject({ list: [1, 2, 3, 9] });
		expect(applyPatch(doc, [{ op: "remove", path: "/list/0" }])).toMatchObject({ list: [2, 3] });
		expect(applyPatch(doc, [{ op: "replace", path: "/a", value: "z" }])).toMatchObject({ a: "z" });
		expect(applyPatch(doc, [{ op: "replace", path: "", value: 5 }])).toBe(5);
	});
	test("escaped keys", () => {
		expect(applyPatch(doc, [{ op: "replace", path: "/o/x~1y", value: 7 }, { op: "remove", path: "/o/m~0n" }])).toMatchObject({ o: { "x/y": 7 } });
	});
	test("move, copy, test", () => {
		expect(applyPatch(doc, [{ op: "move", from: "/a", path: "/c" }])).toEqual({ list: [1, 2, 3], o: doc.o, c: 1 });
		expect(applyPatch(doc, [{ op: "copy", from: "/list/2", path: "/d" }])).toMatchObject({ d: 3, list: [1, 2, 3] });
		expect(applyPatch(doc, [{ op: "test", path: "/list", value: [1, 2, 3] }])).toEqual(doc);
	});
	test("a patch that can't apply is null, and the document is never changed", () => {
		expect(applyPatch(doc, [{ op: "replace", path: "/missing", value: 1 }])).toBeNull();
		expect(applyPatch(doc, [{ op: "remove", path: "/list/3" }])).toBeNull();
		expect(applyPatch(doc, [{ op: "add", path: "/list/9", value: 1 }])).toBeNull();
		expect(applyPatch(doc, [{ op: "test", path: "/a", value: 2 }])).toBeNull();
		expect(applyPatch(doc, [{ op: "add", path: "a", value: 1 }])).toBeNull();
		expect(applyPatch(doc, [{ op: "move", from: "/o", path: "/o/inner" }])).toBeNull();
		expect(applyPatch(doc, [{ op: "add", path: "/b", value: 1 }, { op: "remove", path: "/nope" }])).toBeNull();
		expect(doc).toEqual({ a: 1, list: [1, 2, 3], o: { "x/y": 1, "m~n": 2 } });
	});
	test("no prototype keys", () => {
		expect(applyPatch({}, [{ op: "add", path: "/__proto__", value: { polluted: true } }])).toBeNull();
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});
});
