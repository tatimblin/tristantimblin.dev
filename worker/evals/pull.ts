// Pulls a shared conversation off the /ask Worker, to learn from it: a
// session the owner made on the site and wants an answer in it improved.
// It prints each turn as the Worker answered it (the question, the tools
// and their arguments, the cards, the words), saves the session's JSON
// (sessions are gone a day after their last change, so the copy is what
// a later fix is checked against), and with --case drafts a golden case
// (golden.ts) for the conversation up to a turn: the questions as asked
// and the tools as called, to be edited into what a good answer does.
//
//   bun run session:pull <id or link> [--case <turn>] [--url <Worker>]
//   bun run session:pull --file <saved json> [--case <turn>]
//
// The saved copy goes to worker/evals/sessions/ (not in git: a session
// holds a conversation, and its id is the key to it).

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEvent, type AskEvent } from "@whois/chat-protocol/events";
import { SESSION_PARAM, SessionView, parseSessionId } from "@whois/chat-protocol/session";
import { observe, type TurnView } from "./checks";

const ASK_URL = "https://tristantimblin-ask.tatimblin.workers.dev";
const SAVED = join(dirname(fileURLToPath(import.meta.url)), "sessions");

/** The session id in a bare id or a link (`…/?s=<id>`), or null. */
export function idOf(raw: string): string | null {
	try {
		return parseSessionId(new URL(raw).searchParams.get(SESSION_PARAM));
	} catch {
		return parseSessionId(raw.trim());
	}
}

/** One turn as the Worker answered it: its question and what was shown. */
export interface Pulled {
	n: number;
	q: string;
	cut: boolean;
	view: TurnView;
}

/** The session's turns, oldest first, each read as the evals read an answer. */
export function turnsOf(s: SessionView, today: string): Pulled[] {
	return (s.turns ?? []).map((t) => {
		const events = t.events.map((e) => parseEvent(e)).filter((e): e is AskEvent => e !== null);
		return { n: t.n, q: t.q, cut: !!t.cut, view: observe(events, today) };
	});
}

const args = (a: unknown) => JSON.stringify(a ?? {});

/** The conversation as text: one block a turn. */
export function transcript(s: SessionView, turns: Pulled[]): string {
	const theme = s.view.theme ? `theme: ${s.view.theme.name} (paper ${s.view.theme.paper}, ink ${s.view.theme.ink}, accent ${s.view.theme.accent}, prompt ${s.view.theme.prompt})` : "theme: none set";
	const out = [theme, `expires: ${new Date(s.expiresAt).toISOString()}`];
	for (const t of turns) {
		out.push("", `── turn ${t.n} ──`, `❯ ${t.q}`);
		for (const c of t.view.tools) out.push(`  ▸ ${c.name}(${args(c.args)})`);
		for (const w of t.view.widgets) out.push(`  ▣ ${w.kind}: ${w.text ?? w.title ?? ""}`);
		for (const h of t.view.headings) out.push(`  # ${h}`);
		if (t.view.text) out.push(`  “${t.view.text}”`);
		if (t.view.limit) out.push(`  ! limit (${t.view.limit.reason}): ${t.view.limit.text}`);
		if (t.cut) out.push("  ! the rest of this answer wasn't kept");
	}
	return out.join("\n");
}

/** A golden case's source for turns 1..`upTo`: the questions as asked and
 *  the tools as called, marked to be edited into what good looks like. */
export function draftCase(id: string, turns: Pulled[], upTo: number): string {
	const lines = [`\t{`, `\t\tid: "session.${id.slice(0, 6).toLowerCase().replace(/[^a-z0-9]/g, "")}",`, `\t\tabout: "TODO: what a good answer does here",`, `\t\tturns: [`];
	for (const t of turns.filter((x) => x.n <= upTo)) {
		const calls = t.view.tools.map((c) => `{ name: ${JSON.stringify(c.name)}, args: ${JSON.stringify(c.args ?? {})} }`);
		const last = t.n === upTo;
		lines.push(
			`\t\t\t{`,
			`\t\t\t\tq: ${JSON.stringify(t.q)},`,
			last
				? `\t\t\t\t// As answered: ${calls.join(", ") || "no tool"}. TODO: the tool and words a good answer has.`
				: `\t\t\t\t// As answered, kept as context: ${calls.join(", ") || "no tool"}.`,
			`\t\t\t\texpect: { tools: [[${last ? "/* TODO */" : calls.join(", ")}]], used: answered },`,
			`\t\t\t},`,
		);
	}
	lines.push(`\t\t],`, `\t},`);
	return lines.join("\n");
}

function usage(msg?: string): never {
	if (msg) console.error(msg);
	console.error("usage: bun run session:pull <id or link> [--case <turn>] [--url <Worker>]\n       bun run session:pull --file <saved json> [--case <turn>]");
	process.exit(2);
}

async function main(argv: string[]) {
	let target: string | undefined;
	let file: string | undefined;
	let upTo: number | undefined;
	let url = process.env.ASK_URL ?? ASK_URL;
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]!;
		if (a === "--case") upTo = Number(argv[++i]);
		else if (a === "--url") url = argv[++i] ?? usage("--url needs a value");
		else if (a === "--file") file = argv[++i] ?? usage("--file needs a path");
		else if (a.startsWith("--")) usage(`unknown option ${a}`);
		else target = a;
	}
	if (upTo !== undefined && !(Number.isInteger(upTo) && upTo > 0)) usage("--case needs a turn number");

	let raw: unknown;
	let id: string;
	if (file) {
		raw = JSON.parse(readFileSync(file, "utf8"));
		id = (file.split("/").pop() ?? "saved").replace(/\.json$/, "");
	} else {
		const sid = target ? idOf(target) : null;
		if (!sid) usage("give a session id or a link with ?s=");
		id = sid;
		const res = await fetch(`${url.replace(/\/$/, "")}/session/${sid}`, { headers: { accept: "application/json" } });
		if (res.status === 404) {
			console.error("That session has expired (a day after its last change) or never was.");
			process.exit(1);
		}
		if (!res.ok) throw new Error(`GET /session: ${res.status}`);
		raw = await res.json();
		mkdirSync(SAVED, { recursive: true });
		const path = join(SAVED, `${sid}.json`);
		writeFileSync(path, JSON.stringify(raw, null, "\t"));
		console.error(`saved ${path}`);
	}
	const s = SessionView.safeParse(raw);
	if (!s.success) throw new Error("not a session view");
	const turns = turnsOf(s.data, new Date().toISOString().slice(0, 10));
	console.log(transcript(s.data, turns));
	if (upTo !== undefined) {
		if (!turns.some((t) => t.n === upTo)) usage(`no turn ${upTo} in this session`);
		console.log("\n// A draft for worker/evals/golden.ts:\n" + draftCase(id, turns, upTo));
	}
}

if (import.meta.main) await main(process.argv.slice(2));
