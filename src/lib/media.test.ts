import { describe, expect, test } from "bun:test";
import { media, MEDIA_BASE } from "./media";
import manifest from "../data/media.json";

describe("media", () => {
	test("resolves a logical name to its hash-named key on the media host", () => {
		expect(media("videos/fabric.mp4")).toBe(`${MEDIA_BASE}/${(manifest as Record<string, string>)["videos/fabric.mp4"]}`);
		expect(media("videos/fabric.mp4")).toMatch(/\/videos\/fabric\.[0-9a-f]{8}\.mp4$/);
	});

	test("throws on an unknown name", () => {
		expect(() => media("videos/nope.mp4")).toThrow(/not in src\/data\/media\.json/);
	});
});
