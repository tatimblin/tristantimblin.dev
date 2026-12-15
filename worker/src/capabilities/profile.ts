// Who Tristan is: a small, hand-kept set of public facts, the only place the
// chat learns them. Everything here is already published on the site; the
// source of each is in a comment beside it. Nothing is inferred or filled
// in: a fact the site doesn't publish stays out (see the TODOs), and a
// question about it is declined (the `decline` tool), never guessed.
//
// A reply after this tool is held to it more tightly than after the data
// tools: besides the number check, every name in it (a capitalised word that
// isn't an ordinary sentence opener, a URL, a domain) must appear in the
// facts (ai/grounding.ts unknownNames).

import { z } from "zod";
import { defineCapability } from "../core/capability";
import { list } from "@whois/chat-protocol/cards";

interface ProfileLink {
	label: string;
	href: string;
	/** As said in a sentence: "tristantimblin.dev". */
	text: string;
}

/** The facts, as the site publishes them. */
export const PROFILE = {
	// Every page's <title> and the Person node (src/components/Seo.astro).
	name: "Tristan Timblin",
	// Seo.astro, the Person's jobTitle "Software Engineer".
	role: "software engineer",
	// The homepage's intro (src/pages/index.astro).
	tagline: "American computer programmer and human-computer interaction engineer",
	// /about and the site's default description (src/pages/about.astro, Seo.astro).
	statement: "a craftsman who builds things to be used, finding creativity through empathetic design",
	// "since moving to San Francisco" (src/content/txt/tahoe-mountain-hair.mdx).
	based: "San Francisco",
	// The site (astro.config.ts `site`), its pages, and the Person's sameAs (Seo.astro).
	links: [
		{ label: "site", href: "https://tristantimblin.dev/", text: "tristantimblin.dev" },
		{ label: "posts", href: "https://tristantimblin.dev/txt/", text: "tristantimblin.dev/txt" },
		{ label: "about", href: "https://tristantimblin.dev/about/", text: "tristantimblin.dev/about" },
		{ label: "GitHub", href: "https://github.com/tatimblin", text: "github.com/tatimblin" },
		{ label: "LinkedIn", href: "https://www.linkedin.com/in/tristan-timblin/", text: "linkedin.com/in/tristan-timblin" },
		{ label: "Bluesky", href: "https://bsky.app/profile/tristantimblin.dev", text: "bsky.app/profile/tristantimblin.dev" },
	] satisfies ProfileLink[],
	// The chat's own framing (core/ask.ts: "an uploaded copy of Tristan").
	chat: "an uploaded copy of me, an AI that answers only from what my site publishes",

	// TODO(tristan): fields the site doesn't publish yet, so the chat
	// declines them. Fill one in (and say where it's published) to let the
	// chat answer it, and add its topic below if it needs one:
	// - current: where I work now and what I'm building there
	// - previously: past roles (the posts mention Fisker in 2023; the
	//   posts capability will cite them, so they aren't restated here)
	// - hometown: where I grew up
	// - education: school and what I studied
	// - interests: hobbies beyond what the data cards show
	// - contact: an email or a preferred way to get in touch
} as const;

/** What the tool can be asked about: a closed list, so a question outside
 *  it is the decline tool's. */
export const PROFILE_TOPICS = ["overview", "work", "location", "links", "chat"] as const;
type ProfileTopic = (typeof PROFILE_TOPICS)[number];

const P = PROFILE;
const link = (label: string) => P.links.find((l) => l.label === label)!;

/** The template sentence for a topic, in Tristan's voice. */
export function profileText(topic: ProfileTopic): string {
	switch (topic) {
		case "overview":
			return `I'm ${P.name}, a ${P.role} in ${P.based}: ${P.statement}.`;
		case "work":
			return `I'm a ${P.role}, an ${P.tagline}. I haven't uploaded where I work now.`;
		case "location":
			return `I live in ${P.based}.`;
		case "links":
			return `My site is ${link("site").text}, my posts are at ${link("posts").text}, and my code is at ${link("GitHub").text}.`;
		case "chat":
			return `This is ${P.chat}. More of me is still uploading.`;
	}
}

/** The rows the card shows for a topic. */
function rows(topic: ProfileTopic): { label: string; value?: string; href?: string }[] {
	switch (topic) {
		case "overview":
			return [
				{ label: "name", value: P.name },
				{ label: "role", value: P.role },
				{ label: "based in", value: P.based },
				{ label: "site", value: link("site").text, href: link("site").href },
			];
		case "work":
			return [
				{ label: "role", value: P.role },
				{ label: "now", value: "not uploaded yet" },
				{ label: "posts", value: link("posts").text, href: link("posts").href },
			];
		case "location":
			return [{ label: "based in", value: P.based }];
		case "links":
			return P.links.map((l) => ({ label: l.label, value: l.text, href: l.href }));
		case "chat":
			return [
				{ label: "what", value: "an AI copy" },
				{ label: "about", value: link("about").text, href: link("about").href },
			];
	}
}

const CAPTION: Record<ProfileTopic, string | undefined> = {
	overview: P.statement,
	work: P.tagline,
	location: undefined,
	links: undefined,
	chat: "more of me is still uploading",
};

/** Every string the profile publishes: what a reply after it may name. */
export const profileFacts = (): string[] => [
	P.name,
	...P.name.split(" "),
	P.role,
	P.tagline,
	P.statement,
	P.based,
	P.chat,
	...P.links.flatMap((l) => [l.label, l.href, l.text]),
];

/** A question for each topic: the suggestion, and the templates that answer
 *  them for free when they're offered after an answer. */
const TOPIC_QUESTIONS: Record<ProfileTopic, string> = {
	overview: "who is tristan?",
	work: "what do you do?",
	location: "where are you based?",
	links: "where can I find you online?",
	chat: "what is this chat?",
};

const normal = (q: string) => q.trim().toLowerCase().replace(/[?.!\s]+$/, "");

export const profile = defineCapability({
	name: "profile",
	topic: "who he is",
	hint: "who I am, what I do and where to find me",
	route:
		"Questions about Tristan himself (who he is, what he does, where he lives, where to find him) go to profile. For a question about who you are or what you can do, call about.",
	description:
		"Public facts about Tristan himself, as his site publishes them: topic \"overview\" (name, role, city), \"work\" (his role; where he works now isn't uploaded), \"location\" (the city he lives in), \"links\" (his site, posts, GitHub, LinkedIn, Bluesky) or \"chat\" (what this chat is). Nothing else about him is known: for anything these don't cover, call decline.",
	input: z
		.object({
			topic: z.enum(PROFILE_TOPICS).describe("Which facts: overview, work, location, links or chat."),
		})
		.strict(),
	trust: "own",
	emoji: { key: "👋", mood: "👋🧑‍💻🌉", word: "code", asks: { "": "what do you do?", "📍": "where are you based?", "🔗": "where can I find you online?" } },
	sources: [],
	// A reply after it may name only what the profile publishes.
	names: true,
	run: ({ topic }) => ({ topic, text: profileText(topic), rows: rows(topic) }),
	toModel: (r) => (r ? { topic: r.topic, facts: r.rows.map((x) => ({ [x.label]: x.value, ...(x.href ? { href: x.href } : {}) })) } : null),
	facts: () => profileFacts(),
	toText: (_, { topic }) => profileText(topic),
	toWidget: (r) =>
		r
			? list.make({
					name: "profile",
					title: `tristan · ${r.topic}`,
					items: r.rows,
					...(CAPTION[r.topic] ? { caption: CAPTION[r.topic] } : {}),
				})
			: null,
	suggestions: [{ id: "profile.work", label: TOPIC_QUESTIONS.work, input: { topic: "work" } }],
	templates: [
		{
			id: "profile.topic",
			parse: (q) => {
				const n = normal(q);
				const topic = PROFILE_TOPICS.find((t) => normal(TOPIC_QUESTIONS[t]) === n);
				return topic ? { topic } : null;
			},
		},
	],
	// The other topics, then a data card.
	followups: ({ topic }) => [
		...PROFILE_TOPICS.filter((t) => t !== topic && t !== "chat").map((t) => ({ label: TOPIC_QUESTIONS[t], input: { topic: t } })),
		"rides.lifetime",
	],
});
