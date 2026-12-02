#!/usr/bin/env bash
# Ships one file to the VPS: the committed docs/metrics-wallets.json of HEAD, to
# ~/horagon/docs/metrics-wallets.json. Nothing else: no install, no build, no restart, so it is
# safe inside the live-game window that ops/deploy-keeper.sh refuses. It exists for the agent
# fleet (docs/deploy.md, "Agent fleet"): the fleet refuses to start, dry run included, until the
# VPS copy of the file lists its keys as team-agent, and live it also waits until the public API
# lists them (a web deploy). The keeper reads the same file only at start, so a running keeper is
# not touched. Run it in Git Bash from anywhere in the repo: bash ops/push-fleet-listing.sh
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

HOST="${HORAGON_VPS:-horagon-vps}"
FILE=docs/metrics-wallets.json

if [ -n "$(git status --porcelain -- "$FILE")" ]; then
  echo "Commit $FILE first: this ships HEAD's copy, not the working tree." >&2
  exit 1
fi

# The file must pass the official count's own check before it ships.
node scripts/count-fans.mjs --check-wallets --wallets "$FILE"

echo "Shipping $FILE of $(git rev-parse --short HEAD) to $HOST"
git show "HEAD:$FILE" | ssh "$HOST" \
  'set -eu; f="$HOME/horagon/docs/metrics-wallets.json"; cat > "$f.new"; mv "$f.new" "$f"; echo "team-agent entries on the VPS: $(grep -c "\"team-agent\"" "$f" || true)"'
echo "Done. The fleet reads the file at start: systemctl --user restart horagon-fleet"
