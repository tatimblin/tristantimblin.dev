// The /chat agent's card (A2A 0.3), for agents that find it from the site:
// the card the /ask Worker builds from its registry (src/data/
// chat-agent-card.json, `bun run chat:opening`), its endpoint the Worker's
// /a2a at PUBLIC_ASK_URL. The Worker serves the same card at its own
// /.well-known/agent-card.json. A build without PUBLIC_ASK_URL (local, the
// tests) points at /a2a on this site, which answers nothing.
import type { APIRoute } from "astro";
import card from "../../data/chat-agent-card.json";

export const GET: APIRoute = ({ site }) => {
	const ask = (import.meta.env.PUBLIC_ASK_URL as string | undefined)?.replace(/\/$/, "");
	const url = ask ? `${ask}/a2a` : new URL("/a2a", site ?? "https://tristantimblin.dev").href;
	return new Response(`${JSON.stringify({ ...card, url }, null, "\t")}\n`, { headers: { "content-type": "application/json; charset=utf-8" } });
};
