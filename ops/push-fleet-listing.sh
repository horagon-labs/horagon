#!/usr/bin/env bash
# Ships two files to the VPS: the committed docs/metrics-wallets.json and docs/fleet-wallets.json of
# HEAD, to ~/horagon/docs/. Nothing else: no install, no build, no restart, so it is safe inside the
# live-game window that ops/deploy-keeper.sh refuses. It exists for the agent fleet (docs/deploy.md,
# "Agent fleet"): the fleet refuses to start, dry run included, until the VPS copy of
# docs/fleet-wallets.json names its keys and every one of them is a team wallet of the VPS copy of
# docs/metrics-wallets.json; live it also waits until the public API lists them (a web deploy). The
# keeper reads the wallets file only at start, so a running keeper is not touched. Run it in Git
# Bash from anywhere in the repo: bash ops/push-fleet-listing.sh
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

HOST="${HORAGON_VPS:-horagon-vps}"
WALLETS=docs/metrics-wallets.json
FLEET=docs/fleet-wallets.json

for f in "$WALLETS" "$FLEET"; do
  if [ -n "$(git status --porcelain -- "$f")" ]; then
    echo "Commit $f first: this ships HEAD's copy, not the working tree." >&2
    exit 1
  fi
done

# Both files must pass their checks, as HEAD holds them, before they ship: the wallets file the
# official count's own check, and the fleet file the rule that every fleet pubkey is a team wallet.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git show "HEAD:$WALLETS" > "$tmp/metrics-wallets.json"
git show "HEAD:$FLEET" > "$tmp/fleet-wallets.json"
node scripts/count-fans.mjs --check-wallets --wallets "$tmp/metrics-wallets.json"
node scripts/check-fleet-wallets.mjs --wallets "$tmp/metrics-wallets.json" --fleet "$tmp/fleet-wallets.json"

echo "Shipping $WALLETS and $FLEET of $(git rev-parse --short HEAD) to the VPS"
git archive --format=tar HEAD "$WALLETS" "$FLEET" | ssh "$HOST" '
  set -eu
  cd "$HOME/horagon"
  t=$(mktemp -d "$HOME/horagon/docs/.ship.XXXXXX")
  tar -x -C "$t"
  mv "$t/docs/metrics-wallets.json" docs/metrics-wallets.json
  mv "$t/docs/fleet-wallets.json" docs/fleet-wallets.json
  rm -rf "$t"
  echo "On the VPS: $(grep -c "\"pubkey\"" docs/metrics-wallets.json || true) team wallets in docs/metrics-wallets.json, $(grep -c "\"name\"" docs/fleet-wallets.json || true) fleet agents in docs/fleet-wallets.json"
'
echo "Done. The fleet reads both files at start: systemctl --user restart horagon-fleet"
