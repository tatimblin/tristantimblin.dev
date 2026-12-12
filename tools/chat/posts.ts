// Writes src/data/posts.json, the chat's index of the site's posts and demos
// (src/lib/chat-posts.ts), from src/content. `bun run chat:posts`; `build`
// runs it first, so a deploy always publishes the current index. Commit the
// file when it changes: the Worker bundles it as its fallback copy, and
// src/lib/chat-posts.test.ts fails while it's behind the content.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildPostsIndex, readContent, serialize } from "../../src/lib/chat-posts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const file = `${root}src/data/posts.json`;
const text = serialize(buildPostsIndex(readContent(root)));
let before = "";
try {
	before = readFileSync(file, "utf8");
} catch {
	// a first run
}
if (before !== text) writeFileSync(file, text);
console.log(`src/data/posts.json: ${JSON.parse(text).length} entries, ${text.length} bytes${before === text ? " (unchanged)" : ""}`);
