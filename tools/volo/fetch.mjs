#!/usr/bin/env bun
/**
 * Volo league seasons — every season the account has played, with the schedule
 * and the score of each game that has one.
 *
 * The Data Worker collects this now (data/src/volo/, Wednesdays and Thursdays)
 * and the nightly pulls its snapshot into src/data/volo.json; both build the
 * file with lib.mjs. This is the manual run, for checking a query by hand.
 * Astro imports that JSON in frontmatter, so nothing is fetched at render time
 * and no credential reaches the browser.
 *
 * Volo publishes no API. The player dashboard runs on an ordinary Hasura
 * endpoint with introspection left on, which is what this queries. That is the
 * risk: it is undocumented and unversioned, so a field can vanish between runs.
 * When it does, the fix is to re-introspect rather than to guess — the
 * volo-sports skill's `volo.py introspect --refresh --type games` does it.
 *
 * ONLY THIS ACCOUNT'S OWN DATA, AND NONE OF THE ROSTER. The query (lib.mjs
 * SEASONS) reaches for leagues, teams, scores and fixtures. It deliberately
 * does not touch registrant names, emails, phone numbers or RSVPs: those
 * belong to teammates who did not ask to be published on someone else's home
 * page. Opponent TEAM names are league-public and are the only other-party
 * data stored here.
 * Read-only: the schema exposes mutations that RSVP, register and pay, and this
 * script fires none of them.
 *
 * NOR ANY LOCATION. The output carries no venue, city, league name or deep
 * link. This file is public and is shipped to every visitor, and it already
 * lists kick-off times — adding a place to that would publish a recurring
 * answer to where its owner physically is on a given evening. See lib.mjs toSeason().
 *
 * AN EMPTY SCORE IS NOT A TIE. A game with no game_scores rows has no recorded
 * result — not yet played, not yet scored, or postponed. Those are written with
 * null scores and render as upcoming fixtures. Reporting them as 0–0 would be
 * inventing a result, which is the one thing this must never do.
 *
 * Manual run, with a ~12h ACCESS token from the volo-sports skill's session:
 *   VOLO_TOKEN="…" bun tools/volo/fetch.mjs
 *
 * NEVER WITH THE REFRESH TOKEN. It rotates on every use and the Worker owns the
 * live one (KV `volo_refresh_token`): spending it here strands the Worker until
 * someone re-seeds it. So this script has no refresh path at all.
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { ENDPOINT, SEASONS, seasonsOf, UA, voloFile } from "./lib.mjs";

const OUT_PATH = fileURLToPath(
	new URL("../../src/data/volo.json", import.meta.url),
);

/**
 * Hide a secret from the Action log before it can be echoed anywhere.
 *
 * Only under Actions. The directive is a line of stdout that the runner
 * intercepts; anywhere else it is just the secret printed to a terminal, which
 * is the exact opposite of what it is for — and a local run is precisely where
 * that output gets pasted into a chat window or a scrollback buffer.
 */
function mask(secret) {
	if (secret && process.env.GITHUB_ACTIONS) console.log(`::add-mask::${secret}`);
}

async function graphql(query, variables, accessToken) {
	const response = await fetch(ENDPOINT, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"user-agent": UA,
			// Hasura filters both rows AND columns by role, and game_scores is
			// visible only to PLAYER. Without this header the scores come back
			// as a schema error rather than as empty.
			...(accessToken
				? { authorization: `Bearer ${accessToken}`, "x-hasura-role": "PLAYER" }
				: {}),
		},
		body: JSON.stringify({ query, variables }),
		signal: AbortSignal.timeout(30_000),
	});
	if (!response.ok) {
		throw new Error(
			`${response.status} ${response.statusText} from the Volo API` +
				(response.status === 403 ? " (Cloudflare rejected the client, not the token)" : ""),
		);
	}
	const body = await response.json();
	if (body.errors?.length) {
		throw new Error(body.errors.map((e) => e.message).join("; "));
	}
	return body.data;
}

/** The account behind an access token, from its Hasura claims. */
function authenticate() {
	const accessToken = process.env.VOLO_TOKEN;
	if (!accessToken) {
		throw new Error(
			"VOLO_TOKEN (an access token) is not set. The refresh token belongs to the Data Worker: don't use it here.",
		);
	}
	mask(accessToken);
	const claims = JSON.parse(
		Buffer.from(accessToken.split(".")[1], "base64url").toString("utf8"),
	);
	const hasura = claims["https://hasura.io/jwt/claims"] ?? {};
	return { userId: hasura["x-hasura-user-id"], username: null, accessToken };
}

async function main() {
	const { userId, username, accessToken } = authenticate();
	const { registrants } = await graphql(SEASONS, { userId }, accessToken);
	const seasons = seasonsOf(registrants);
	await writeFile(OUT_PATH, voloFile({ updated: new Date().toISOString(), username, seasons }), "utf8");
	console.log(
		`Wrote ${seasons.length} seasons ` +
			`(${seasons.reduce((n, s) => n + s.games.length, 0)} games) to ${OUT_PATH}`,
	);
}

main().catch((err) => {
	console.error(`::error::${err?.stack ?? err}`);
	process.exit(1);
});
