import { expect, test } from "bun:test";
import { media } from "../lib/media";
import clips from "./data/video-clips.json";

test("every carousel clip has an mp4 and a webm in the manifest", () => {
	for (const clip of clips) {
		expect(() => media(clip.src)).not.toThrow();
		expect(() => media(clip.src.replace(/\.mp4$/, ".webm"))).not.toThrow();
	}
});
