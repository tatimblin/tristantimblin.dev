// The agent card (A2A protocol 0.3): what the /chat agent is, where to
// reach it and what it can do, built from the registry so its skills are
// the tools. The Worker serves it at /.well-known/agent-card.json with its
// own /a2a as the endpoint; `bun run chat:opening` writes it, less the
// endpoint, to src/data/chat-agent-card.json, which the site serves at
// tristantimblin.dev/.well-known/agent-card.json with PUBLIC_ASK_URL's.
//
// Agents take text: the emoji-first steps of the page (its stages) are the
// page's, never asked of an agent.

import { REGISTRY } from "./capabilities";
import { SITE_ORIGIN } from "./sources/posts";

const AGENT_NAME = "Uploaded Tristan";
const AGENT_DESCRIPTION =
	"An uploaded copy of Tristan Timblin, a software engineer in San Francisco: it answers from what his site publishes (his bike rides, what he's listening to, who he is, how often he does things, the movies he sees and what he's written) and can change the colours of the page it shares with a visitor. Each conversation is a session (its contextId): every reply carries the session's link, and a change made in it shows on every page open on that link, for a day after its last change.";

/** The card without its endpoint: the site fills `url` in. */
export function agentCardBody(site = SITE_ORIGIN) {
	const home = site.replace(/\/$/, "");
	return {
		protocolVersion: "0.3.0",
		name: AGENT_NAME,
		description: AGENT_DESCRIPTION,
		preferredTransport: "JSONRPC",
		version: "1.0.0",
		provider: { organization: "Tristan Timblin", url: `${home}/` },
		documentationUrl: `${home}/chat/`,
		capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
		defaultInputModes: ["text/plain"],
		defaultOutputModes: ["text/plain", "application/json"],
		skills: REGISTRY.capabilities.map((c) => ({
			id: c.name,
			name: c.topic,
			description: c.description,
			// A tool with an effect writes to the session; the rest only read.
			tags: c.effect ? ["write", `session-${c.effect}`] : ["read-only", c.partOf ?? c.name],
			examples: (c.examples ?? c.suggestions.map((s) => s.label)).slice(0, 3),
		})),
	};
}

/** The whole card, its endpoint the Worker's own /a2a. */
export const agentCard = (origin: string, site?: string) => ({ ...agentCardBody(site), url: `${origin}/a2a` });
