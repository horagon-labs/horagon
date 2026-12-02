#!/usr/bin/env bash
# The local chain for apps/keeper/scripts/clutch-surfpool.ts (docs/clutch-window.md section 16):
# the two processes of scripts/program-it.sh, without its test run, at a low CPU priority and with
# ports that can be moved. solana-test-validator clones pm-AMM and Metaplex from devnet (reads
# only) and loads a horagon.so at the program id with a throwaway upgrade authority; Surfpool forks
# it for surfnet_timeTravel. It needs no checkout: copy this file and a horagon.so into a work
# directory on the Linux host, then
#   bash -l clutch-surfnet.sh start <throwaway admin pubkey> <path to horagon.so>
#   bash -l clutch-surfnet.sh status
#   bash -l clutch-surfnet.sh stop
# `start` returns once both answer and leaves them running in the background (pids in the work
# directory); `stop` ends both and drops the ledger when it holds more than 2 GB.
# Environment (defaults): CLUTCH_WORK (this file's directory), CLUTCH_RPC_PORT (8899, WebSocket on
# the next port), CLUTCH_UPSTREAM_PORT (28899), CLUTCH_FAUCET_PORT (29900),
# CLUTCH_MIN_AVAILABLE_MB (1200), CLUTCH_NICE (15), CLUTCH_BIND (127.0.0.1, the validator's bind
# address; set it empty for the validator's own default). The Solana CLI reads the chain with a
# throwaway keypair made here (cli-throwaway.json), never the host's default keypair.
set -euo pipefail

HORAGON=HtDJ3vfx8vtFSmskm2Ks39kBMuDmFZH3H2B173BB9qHF
PM_AMM=GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y
METAPLEX=metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s
WORK="${CLUTCH_WORK:-$(cd "$(dirname "$0")" && pwd)}"
RPC_PORT="${CLUTCH_RPC_PORT:-8899}"
WS_PORT=$((RPC_PORT + 1))
UPSTREAM_PORT="${CLUTCH_UPSTREAM_PORT:-28899}"
FAUCET_PORT="${CLUTCH_FAUCET_PORT:-29900}"
MIN_AVAILABLE_MB="${CLUTCH_MIN_AVAILABLE_MB:-1200}"
NICE="${CLUTCH_NICE:-15}"
BIND="${CLUTCH_BIND-127.0.0.1}"
UPSTREAM="http://127.0.0.1:$UPSTREAM_PORT"
RPC="http://127.0.0.1:$RPC_PORT"

fail() {
  echo "clutch-surfnet: $*" >&2
  exit 1
}

port_busy() {
  ss -ltnH | awk '{print $4}' | grep -qE "[:.]$1\$"
}

slot_of() {
  curl -s -m 5 -X POST -H 'content-type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getSlot"}' "$1" 2>/dev/null |
    sed -n 's/.*"result":\([0-9][0-9]*\).*/\1/p' || true
}

# Returns once $1 answers getSlot with a slot of at least $3; fails when process $2 has exited or
# after 180 s.
wait_for_slot() {
  local url=$1 pid=$2 min=$3 slot
  for _ in $(seq 1 180); do
    slot=$(slot_of "$url")
    if [ -n "$slot" ] && [ "$slot" -ge "$min" ]; then
      return 0
    fi
    kill -0 "$pid" 2>/dev/null || return 1
    sleep 1
  done
  return 1
}

alive() {
  [ -f "$WORK/$1.pid" ] && kill -0 "$(cat "$WORK/$1.pid")" 2>/dev/null
}

stop_one() {
  local name=$1 pid
  [ -f "$WORK/$name.pid" ] || return 0
  pid=$(cat "$WORK/$name.pid")
  if kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    for _ in $(seq 1 20); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.5
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -9 "$pid" 2>/dev/null || true
    fi
    echo "clutch-surfnet: stopped $name"
  fi
  rm -f "$WORK/$name.pid"
}

cmd_stop() {
  stop_one surfpool
  stop_one validator
  if [ -d "$WORK/ledger" ]; then
    local kb
    kb=$(du -sk "$WORK/ledger" | cut -f1)
    echo "clutch-surfnet: ledger $((kb / 1024)) MB"
    if [ "$kb" -gt $((2 * 1024 * 1024)) ]; then
      rm -rf "$WORK/ledger"
      echo "clutch-surfnet: ledger over 2 GB, removed"
    fi
  fi
}

cmd_status() {
  for name in validator surfpool; do
    if alive "$name"; then echo "$name running"; else echo "$name not running"; fi
  done
  echo "upstream slot: $(slot_of "$UPSTREAM")"
  echo "surfpool slot: $(slot_of "$RPC")"
}

cmd_start() {
  local admin=${1:-} so=${2:-}
  [ -n "$admin" ] && [ -n "$so" ] || fail "usage: clutch-surfnet.sh start <admin pubkey> <horagon.so>"
  [ -f "$so" ] || fail "no $so"
  for tool in solana-test-validator solana solana-keygen surfpool curl ss setsid; do
    command -v "$tool" >/dev/null || fail "$tool is not on PATH (run under bash -l)"
  done
  alive validator && fail "a validator from this directory is running: stop it first"
  alive surfpool && fail "a Surfpool from this directory is running: stop it first"
  local available
  available=$(free -m | awk '/^Mem:/ {print $7}')
  if [ "$available" -lt "$MIN_AVAILABLE_MB" ]; then
    fail "only $available MB available (need $MIN_AVAILABLE_MB): not starting"
  fi
  echo "clutch-surfnet: $available MB available"
  for p in "$RPC_PORT" "$WS_PORT" 8001 8002 8003 8004 "$UPSTREAM_PORT" "$FAUCET_PORT"; do
    port_busy "$p" && fail "port $p is in use: pick other ports (CLUTCH_*_PORT)"
  done
  echo "clutch-surfnet: horagon.so sha256 $(sha256sum "$so" | cut -d' ' -f1)"

  mkdir -p "$WORK/surfnet"
  rm -rf "$WORK/ledger"
  local cli="$WORK/cli-throwaway.json"
  [ -f "$cli" ] || solana-keygen new --no-bip39-passphrase --silent --outfile "$cli" >/dev/null
  local bind=()
  if [ -n "$BIND" ]; then bind=(--bind-address "$BIND"); fi
  # The clone reads devnet once, at startup; a busy public RPC gets two more tries.
  local pid
  for attempt in 1 2 3; do
    echo "clutch-surfnet: starting solana-test-validator at $UPSTREAM (attempt $attempt)"
    setsid nice -n "$NICE" solana-test-validator --reset --quiet --ledger "$WORK/ledger" \
      --rpc-port "$UPSTREAM_PORT" --faucet-port "$FAUCET_PORT" \
      --dynamic-port-range 30000-31000 ${bind[@]+"${bind[@]}"} \
      --url devnet \
      --clone-upgradeable-program "$PM_AMM" \
      --clone-upgradeable-program "$METAPLEX" \
      --upgradeable-program "$HORAGON" "$so" "$admin" \
      </dev/null >>"$WORK/test-validator.out" 2>&1 &
    pid=$!
    echo "$pid" >"$WORK/validator.pid"
    # A few slots in, so that the loaded programs are past their deployment slot.
    if wait_for_slot "$UPSTREAM" "$pid" 5; then
      break
    fi
    stop_one validator
    if [ "$attempt" = 3 ]; then
      tail -n 40 "$WORK/test-validator.out" >&2 || true
      fail "solana-test-validator did not start: $WORK/test-validator.out"
    fi
    sleep 10
  done

  local show
  if ! show=$(solana program show --keypair "$cli" --url "$UPSTREAM" --output json-compact "$HORAGON"); then
    cmd_stop
    fail "solana program show failed on $UPSTREAM"
  fi
  case "$show" in
    *"\"authority\":\"$admin\""*) ;;
    *)
      cmd_stop
      fail "the program's upgrade authority is not $admin: $show"
      ;;
  esac
  echo "clutch-surfnet: horagon loaded, upgrade authority $admin"

  echo "clutch-surfnet: starting Surfpool at $RPC, forking $UPSTREAM"
  # From an empty directory: inside an Anchor workspace Surfpool plans deployments of its own.
  (cd "$WORK/surfnet" && exec setsid nice -n "$NICE" surfpool start --rpc-url "$UPSTREAM" \
    --host 127.0.0.1 --port "$RPC_PORT" --ws-port "$WS_PORT" --no-tui --no-studio --no-deploy) \
    </dev/null >"$WORK/surfpool.out" 2>&1 &
  pid=$!
  echo "$pid" >"$WORK/surfpool.pid"
  if ! wait_for_slot "$RPC" "$pid" 1; then
    tail -n 40 "$WORK/surfpool.out" >&2 || true
    cmd_stop
    fail "Surfpool did not start: $WORK/surfpool.out"
  fi
  # Loads the program through Surfpool once, before the driver's first transaction.
  solana program show --keypair "$cli" --url "$RPC" "$HORAGON" >/dev/null ||
    echo "clutch-surfnet: warning: Surfpool could not show the program yet"
  echo "clutch-surfnet: ready (RPC $RPC_PORT, WebSocket $WS_PORT); stop with: bash -l $0 stop"
}

case "${1:-}" in
  start) cmd_start "${2:-}" "${3:-}" ;;
  stop) cmd_stop ;;
  status) cmd_status ;;
  *) fail "usage: clutch-surfnet.sh start <admin pubkey> <horagon.so> | status | stop" ;;
esac
