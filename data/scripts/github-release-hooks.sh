#!/usr/bin/env bash
# The release webhooks: a new random GITHUB_WEBHOOK_SECRET on the data
# Worker, and a Releases-only webhook with the same secret on every
# repository in REPOS (added, or updated if one already points here). Then
# each hook's last ping. A Worker secret can't be read back, so onboarding a
# repository is: add it to REPOS and rerun (every hook gets the new secret).
# The secret is never printed. Run from data/, with gh and wrangler logged in.
set -euo pipefail

OWNER=tatimblin
REPOS=(spotify-stream-player dotgrid sonos-sdk sonos-cli aptitude sub-human meetLolla vscode-fleet delldisplay)
URL=https://tristantimblin-data.tatimblin.workers.dev/v1/github/webhook

cd "$(dirname "$0")/.."
SECRET=$(openssl rand -hex 32)
printf '%s' "$SECRET" | bunx wrangler@4 secret put GITHUB_WEBHOOK_SECRET >/dev/null
echo "secret set"
sleep 10 # let the Worker pick up the secret before the pings

for r in "${REPOS[@]}"; do
	id=$(gh api "repos/$OWNER/$r/hooks" --jq "[.[] | select(.config.url == \"$URL\")][0].id")
	args=(-f "config[url]=$URL" -f "config[content_type]=json" -f "config[secret]=$SECRET" -F active=true -f "events[]=release")
	if [[ -n "$id" && "$id" != "null" ]]; then
		gh api -X PATCH "repos/$OWNER/$r/hooks/$id" "${args[@]}" --jq "\"$r: updated \(.id)\""
	else
		gh api -X POST "repos/$OWNER/$r/hooks" -f name=web "${args[@]}" --jq "\"$r: created \(.id)\""
	fi
done
unset SECRET

sleep 15
for r in "${REPOS[@]}"; do
	gh api "repos/$OWNER/$r/hooks" --jq "[.[] | select(.config.url == \"$URL\")][0] | \"$r ping: \(.last_response.code // \"none\") \(.last_response.status // \"\")\""
done
