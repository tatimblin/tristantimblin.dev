// `p10k configure` on the page: Powerlevel10k's wizard, cut to the four
// settings the prompt line has (@whois/chat-protocol/p10k). It asks in the
// scrollback, one question at a time, as the real one does: each choice a
// key (1, 2 … or y / n) and a button, q to quit. The answers become one
// command, `p10k configure --style … --lines … --accent … --transient …`,
// which the client then asks the Worker (configure_prompt), so the change
// goes to the session as any other would. Nothing is sent until the end.

import type { PromptConfig } from "@whois/chat-protocol/session";
import { xterm256 } from "@whois/chat-protocol/p10k";
import { el } from "./dom";

interface Choice {
	key: string;
	label: string;
	value: PromptConfig[keyof PromptConfig];
	/** An xterm index to show as a swatch. */
	swatch?: number;
}
interface Question {
	setting: keyof PromptConfig;
	title: string;
	choices: Choice[];
}

/** The accents on offer: p10k's own lean ❯ (76), and three of its others. */
const ACCENTS: [number, string][] = [
	[208, "orange"],
	[76, "green"],
	[39, "blue"],
	[170, "pink"],
];

export const QUESTIONS: Question[] = [
	{
		setting: "style",
		title: "Prompt Style",
		choices: [
			{ key: "1", label: "Lean", value: "lean" },
			{ key: "2", label: "Rainbow", value: "rainbow" },
		],
	},
	{
		setting: "lines",
		title: "Prompt Height",
		choices: [
			{ key: "1", label: "One line", value: 1 },
			{ key: "2", label: "Two lines", value: 2 },
		],
	},
	{
		setting: "accent",
		title: "Prompt Colour",
		choices: [
			...ACCENTS.map(([n, name], i): Choice => ({ key: String(i + 1), label: `${name} (${n})`, value: n, swatch: n })),
			{ key: String(ACCENTS.length + 1), label: "the theme's", value: null },
		],
	},
	{
		setting: "transient",
		title: "Enable Transient Prompt?",
		choices: [
			{ key: "y", label: "Yes", value: true },
			{ key: "n", label: "No", value: false },
		],
	},
];

const QUIT = "q";

/** Asks QUESTIONS in `host`, each under the last. Resolves with the
 *  answers, or null when the visitor quits (q, Escape) or `signal` aborts.
 *  `changed`: something was drawn (the column follows it). */
export function wizard(host: HTMLElement, signal: AbortSignal, changed: () => void): Promise<Partial<PromptConfig> | null> {
	return new Promise((resolve) => {
		const answers: Partial<PromptConfig> = {};
		const done = new AbortController();
		const finish = (r: Partial<PromptConfig> | null) => {
			done.abort();
			resolve(r);
		};
		signal.addEventListener("abort", () => finish(null), { once: true, signal: done.signal });

		let i = 0;
		let group: HTMLElement | null = null;

		const answered = (text: string) => {
			group?.replaceWith(el("p", "chat-p10k-answer", `❯ ${text}`));
			group = null;
		};
		const pick = (c: Choice) => {
			answered(`(${c.key}) ${c.label}`);
			(answers as Record<string, unknown>)[QUESTIONS[i]!.setting] = c.value;
			i++;
			if (i < QUESTIONS.length) ask();
			else finish(answers);
		};
		const quit = () => {
			answered(`(${QUIT}) Quit and do nothing.`);
			changed();
			finish(null);
		};
		const ask = () => {
			const q = QUESTIONS[i]!;
			const title = el("p", "chat-p10k-q", q.title);
			group = el("div", "chat-p10k-choices");
			group.setAttribute("role", "group");
			group.setAttribute("aria-label", q.title);
			for (const c of q.choices) {
				const b = el("button", "chat-p10k-choice");
				b.type = "button";
				b.dataset.key = c.key;
				if (c.swatch !== undefined) {
					const s = el("span", "chat-p10k-swatch");
					s.setAttribute("aria-hidden", "true");
					s.style.setProperty("--swatch", xterm256(c.swatch));
					b.append(s);
				}
				b.append(`(${c.key}) ${c.label}`);
				b.addEventListener("click", () => pick(c), { signal: done.signal });
				group.append(b);
			}
			const q2 = el("button", "chat-p10k-choice", `(${QUIT}) Quit`);
			q2.type = "button";
			q2.addEventListener("click", quit, { signal: done.signal });
			group.append(q2);
			host.append(title, group);
			group.querySelector("button")?.focus({ preventScroll: true });
			changed();
		};

		document.addEventListener(
			"keydown",
			(e) => {
				if (e.ctrlKey || e.metaKey || e.altKey) return;
				const k = e.key.toLowerCase();
				const c = QUESTIONS[i]?.choices.find((x) => x.key === k);
				if (c) pick(c);
				else if (k === QUIT || k === "escape") quit();
				else return;
				e.preventDefault();
			},
			{ signal: done.signal },
		);
		ask();
	});
}
