import { describe, expect, test } from "bun:test";
import type { Sources } from "./core/ask";
import { decodeEvents, type AskEvent } from "./core/events";
import { allowedOrigin, handle, options } from "./handler";
import { parseRides } from "./tools/biking";

const src: Sources = {
	rides: () => parseRides("date,rides,distance,duration\n2026-12-10,10,20.0,7200\n2026-12-11,11,22.5,8000\n"),
	nowPlaying: async () => ({ playing: true, track: "New Slang", artists: "The Shins" }),
};
const events = async (res: Response) => {
	const out: AskEvent[] = [];
	for await (const e of decodeEvents(res.body!)) out.push(e);
	return out;
};

describe("handle", () => {
	test("GET /ask streams NDJSON", async () => {
		const res = await handle(new Request("https://w/ask?q=how+far+have+you+biked"), {}, src);
		expect(res.headers.get("content-type")).toStartWith("application/x-ndjson");
		const ev = await events(res);
		expect(ev.map((e) => e.type)).toEqual(["tool", "text", "widget", "doodle", "done"]);
	});
	test("POST /ask", async () => {
		const res = await handle(
			new Request("https://w/ask", { method: "POST", body: JSON.stringify({ q: "what are you listening to" }) }),
			{},
			src,
		);
		expect((await events(res))[1]).toEqual({ type: "text", text: "Right now I'm listening to New Slang by The Shins." });
	});
	test("bad requests", async () => {
		expect((await handle(new Request("https://w/ask", { method: "POST", body: "nope" }), {}, src)).status).toBe(400);
		expect((await handle(new Request("https://w/ask?q=" + "x".repeat(201)), {}, src)).status).toBe(413);
		expect((await handle(new Request("https://w/ask", { method: "DELETE" }), {}, src)).status).toBe(405);
		expect((await handle(new Request("https://w/elsewhere"), {}, src)).status).toBe(404);
	});
	test("GET /opening", async () => {
		expect((await events(await handle(new Request("https://w/opening"), {}, src)))[0]!.type).toBe("heading");
	});
	test("CORS for the site, its previews and localhost only", async () => {
		const res = await handle(new Request("https://w/ask?q=help", { headers: { origin: "https://tristantimblin.dev" } }), {}, src);
		expect(res.headers.get("access-control-allow-origin")).toBe("https://tristantimblin.dev");
		expect(allowedOrigin("https://abc123.tristantimblin.pages.dev")).toBe("https://abc123.tristantimblin.pages.dev");
		expect(allowedOrigin("http://localhost:4321")).toBe("http://localhost:4321");
		expect(allowedOrigin("https://evil.example")).toBeNull();
		expect(allowedOrigin("https://tristantimblin.dev.evil.example")).toBeNull();
		expect(allowedOrigin(null)).toBeNull();
	});
});

test("the model path is off unless AI_ENABLED is true", () => {
	const ai = { run: async () => null };
	expect(options({ AI: ai })).toEqual({});
	expect(options({ AI: ai, ANTHROPIC_API_KEY: "sk-test" })).toEqual({});
	expect(options({ AI_ENABLED: "false", AI: ai })).toEqual({});
});

test("Workers AI is the default provider and needs its binding", () => {
	const ai = { run: async () => null };
	expect(options({ AI_ENABLED: "true" })).toEqual({});
	expect(Object.keys(options({ AI_ENABLED: "true", AI: ai }))).toEqual(["model"]);
	expect(Object.keys(options({ AI_ENABLED: "true", AI_PROVIDER: "workers-ai", AI: ai }))).toEqual(["model"]);
	// A Claude key alone doesn't switch providers.
	expect(options({ AI_ENABLED: "true", ANTHROPIC_API_KEY: "sk-test" })).toEqual({});
});

test("AI_PROVIDER claude switches to Claude, which needs the key", () => {
	const ai = { run: async () => null };
	expect(options({ AI_ENABLED: "true", AI_PROVIDER: "claude", AI: ai })).toEqual({});
	expect(options({ AI_ENABLED: "true", AI_PROVIDER: "claude", ANTHROPIC_API_KEY: "" })).toEqual({});
	expect(Object.keys(options({ AI_ENABLED: "true", AI_PROVIDER: "Claude ", ANTHROPIC_API_KEY: "sk-test" }))).toEqual(["model"]);
});
