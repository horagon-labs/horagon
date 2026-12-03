# Agent fleet and first-glance proof

Status: design spec, written 2026-12-02 (UTC) for branch `r-fleet` (from 5d5a211, which already
carries the Clutch Window). It is the source of truth for the build. A builder who must deviate
writes the deviation and the reason in their commit message; this file is edited by the lead only.

Deployed status (2026-12-03, UTC). The fleet ran in dry run through ET 2026-12-02: over 2,970
ticks it made 73 decisions it would have sent and 493 holds (`clutch-reserve`, `ping-pong`,
`bot-courtesy`, `night-cap`, `market-gap`), log line of 05:59. Each fleet wallet holds 1,000
mUSDC, and devnet SOL was moved to them from team keys at 06:10 (`fleet-steady` 2.0 SOL,
`fleet-closer` 3.5, `fleet-momentum`, `fleet-fade` and `fleet-anchor` 1.5 each). `FLEET_LIVE=1` since the restart at 06:37: "fleet LIVE: 5 agents, caps 40 mUSDC per swap,
400 mUSDC and 15 swaps per game each, one fleet swap per market per 180 s". No live NBA market
has opened since, so fleet swaps are 0 (`GET /api/v1/proof` `swaps.fleet` at 06:48:55). The first
live market opens 2026-12-03 23:30 (WAS@MIA, tip 2026-12-04 00:30).

## 1. What it is, and the line it never crosses

The site reads thin: a screener who opens it sees a dial, one disclosed bot and a count of 51
results. The chain holds much more than that, and from tonight it will hold more again. Three
parts:

1. **Agent fleet.** Five disclosed Horagon agents, each a different strategy built on
   `packages/agent-kit`, trade the live NBA winner markets from their own devnet keys. They
   disagree with each other and with `horagon:bot` on purpose, under hard caps, so a market's
   price has more than one opinion behind it.
2. **First-glance proof.** Right under the home hero: a strip of real counts read from the chain
   data the indexer already keeps (results final on chain, swaps split by who sent them, mUSDC
   volume, agents trading, nights run, transactions), each linking to its source, and a short
   chain tape of the newest transactions with an explorer link and the actor named.
3. **Agents board.** `/agent` becomes a board of every agent that trades: `horagon:bot`, the
   fleet, and outside kit agents. Strategy, swaps, games, volume, and a calibration measure
   (Brier score of the price before and after its swaps against the final result). A measurement,
   never a ranking and never a profit board.

The line: every number shown is read from the chain or the indexer's copy of it and says what it
counts. Every fleet wallet is appended to `docs/metrics-wallets.json` with role `team-burner` (one
of the pre-registered roles) in a public commit before its first swap, so `scripts/count-fans.mjs`
(the official count, rules frozen in `docs/metrics.md`) puts it in the team class: it classes by
pubkey, whatever the role. Which team wallet is which fleet agent is in a separate file,
`docs/fleet-wallets.json` (`{ "version": 1, "agents": [{ "name", "pubkey" }] }`, names from
`FLEET_AGENTS`), and every pubkey there must also be a team wallet of `docs/metrics-wallets.json`
(`scripts/check-fleet-wallets.mjs`; the fleet refuses to start otherwise). Fleet swaps also carry the `horagon:bot`
memo (bot rule (a)) and an `agent:<name>` memo. No fan count, fan wallet count or "3-Night Fans"
number can grow from fleet activity, and every screen that shows a fleet swap says it is a
Horagon agent. If a fan count is 1, the page says 1.

## 2. Foundation (done in this branch before the lanes start)

Small shared changes both lanes build on. Committed with tests in the foundation commit.

| File                                                               | Change                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/count-fans.mjs`, `scripts/count-fans.d.mts`               | Unchanged: the roles stay exactly the pre-registered ones. (A first draft added a new role for the fleet; it was reverted, because `ops/prepush-check.sh` checks every change to the wallets file with the pre-registration commit's own script, which rejects an unknown role.)  |
| `packages/sdk/test/metrics/core.test.ts`, `wallets-file.test.ts`   | A `team-burner` fleet wallet with the bot memo over three nights stays team and adds no 3-Night Fan. Every role in the repo's `docs/metrics-wallets.json` is one of the pre-registered ten.                                                                                       |
| `docs/fleet-wallets.json` (new), `scripts/check-fleet-wallets.mjs` | Which team wallet is which fleet agent. The check: every pubkey is a team wallet of `docs/metrics-wallets.json` (any role) and not the reference agent's, names and pubkeys unique. Node built-ins only, run by the fleet at start and by `ops/push-fleet-listing.sh`.            |
| `packages/sdk/src/fleet.ts` (new), `src/index.ts`                  | `FLEET_AGENTS` (name, title, one-liner per agent, section 3.2), `fleetAgent(name)`. The names pass `isValidAgentName`. Test: `packages/sdk/test/fleet.test.ts`.                                                                                                                   |
| `packages/api/src/team-wallets.ts` (new)                           | `TEAM_WALLETS`, `TEAM_WALLET_ROLES` and `FLEET_WALLETS`, built from `docs/metrics-wallets.json` and `docs/fleet-wallets.json` imported at build time (as `packages/mcp` and `packages/agent-kit` already do). `FLEET_WALLETS` is the fleet file's pubkeys that are team wallets.  |
| `packages/api/src/activity.ts`                                     | Re-exports `TEAM_WALLETS` from `team-wallets.ts` (the hand-copied list is gone). `counterpartyOf` gives a fleet wallet `{ kind: 'team', name: <its agent:<name> memo> }`, so `/games/{id}/swaps` names fleet swaps without a schema change. Other team wallets keep `name: null`. |
| `packages/api/test/activity.test.ts`, `fleet-agents.test.ts` (new) | The team list equals the file, roles included, and the fleet equals the fleet file; a mocked fleet wallet is team, named, never a fan or an outside agent even at a bot rate.                                                                                                     |

Also in the foundation: `apps/web/turbo.json` lists `docs/metrics-wallets.json` and
`docs/fleet-wallets.json` as build inputs (the web bundle now carries them), and `apps/web/test/first-load-graph.test.ts` treats a `.json`
import as a leaf, like a stylesheet. `pnpm build` and `node apps/web/scripts/size.mjs` were run
green on the foundation commit.

Every other reader of team wallets already treats any listed pubkey as team, whatever its role
(checked): `scripts/count-fans.mjs` (`countFans`: set of pubkeys), `packages/mcp/src/classify.ts`
(bundled JSON, pubkeys), `packages/agent-kit/src/team-wallets.ts` (refuses every listed pubkey,
so the kit CLI never runs as a fleet key: correct, the fleet does not use the CLI),
`packages/api/src/activity.ts` (now from the JSON), `apps/keeper/src/agent/listing.ts` (checks
only its own wallet for `team-burner`; unaffected). `packages/db` `wallets.kind` ('team') is
written by `horagon-ops team` and read by nothing that counts fans; the lead may also run
`horagon-ops team <pubkey>` for each fleet wallet (section 7), not required.

## 3. Lane A: the fleet (`apps/fleet`)

### 3.1 Shape

One Node 22 process, `apps/fleet`, run by tsx under a systemd user unit like the reference agent.
It imports `Runner`, `runConfig`, `fileLedger`, `memoryLedger`, `lockAgent`, `ledgerPath`,
`lockPath`, `loadKey`, `keygen`, `checkCluster`, `checkRpcUrl` and `defineStrategy` from
`@horagon/agent-kit`, so every swap goes through the kit's own guards (live game, past tip-off,
not the horn, 120 s end buffer, fresh model, open market, 30 s own cooldown, caps from the
ledger, devnet genesis) and its sizing. It does not call the kit CLI (whose `checkAgentKey`
refuses team wallets, by design) and changes nothing in `packages/agent-kit`.

Per tick (every 20 s): read the kill switch, then run each agent's `Runner.round()` in turn, the
starting agent rotating each tick. Rounds are sequential, so the coordinator (3.4) sees every
fleet swap of this tick before the next agent decides. One shared `HoragonClient` wrapped in a
10 s read cache for `games.list` and `games.history` (the five runners read the same games), one
shared `Connection`. Budget: under 200 MB RSS (`MemoryMax=256M` in the unit); log RSS with each
tick summary every 10 min.

Files (all new, all lane A):

```
apps/fleet/package.json          @horagon/fleet; deps: @horagon/agent-kit, @horagon/sdk,
                                 @solana/web3.js, tsx, zod (same ranges as the keeper);
                                 scripts: typecheck, test, start (tsx src/main.ts), keygen
apps/fleet/tsconfig.json         extends ../../tsconfig.base.json
apps/fleet/vitest.config.ts
apps/fleet/turbo.json            test/typecheck inputs + both wallet files and the check; dependsOn
                                 the kit's build (it resolves to dist)
apps/fleet/src/main.ts           env, start checks (3.6), the tick loop, SIGTERM
apps/fleet/src/config.ts         zod env schema (3.7)
apps/fleet/src/listing.ts        "does docs/fleet-wallets.json name this pubkey for this agent,
                                 and is every fleet pubkey a team wallet" (reads the repo files)
apps/fleet/src/coordinator.ts    fleet-wide gates and the call clamp (3.4)
apps/fleet/src/fans.ts           fan courtesy: newest swaps per live game via /games/{id}/swaps
apps/fleet/src/funding.ts        SOL airdrop and mUSDC faucet top-ups (3.5)
apps/fleet/src/api-cache.ts      the shared 10 s read cache
apps/fleet/src/keygen.ts         `pnpm --filter @horagon/fleet keygen`: one key per FLEET_AGENTS
                                 name under FLEET_HOME/keys, refuses to overwrite, prints
                                 "<name> <pubkey>" lines only
apps/fleet/src/strategies/*.ts   one file per agent (3.2), pure, with per-market memory
apps/fleet/test/*.test.ts
ops/systemd/horagon-fleet.service
ops/deploy-keeper.sh             also installs @horagon/fleet, builds the kit, copies the unit;
                                 never enables, starts or restarts the fleet
docs/runbook.md                  new procedure "Fleet" (start, stop, kill switch, funding, keys)
docs/deploy.md                   the fleet's deploy steps (section 7 of this file)
pnpm-lock.yaml                   the new importer (`pnpm install`, no new external package)
```

Lane A touches nothing else: not `apps/keeper`, not `packages/*`, not `docs/agents.md`, not the
README, not `docs/metrics-wallets.json` (the lead appends, section 7).

### 3.2 The five agents

All buy only (the kit never sells), NBA winner markets only, never Practice. Each keeps a small
per-market memory of the inputs it saw (`{ now, homePrice, model, homeScore, awayScore }`, the
last 20 minutes, dropped when the market leaves the live list). A restart forgets it; an agent
needs a few minutes of readings before it acts again, which is the safe side. "Side price" is the
price of the side it buys; "side model" is the model's chance for that side.

| Name             | Title          | One-liner (shown on the board, exact)                                                                  |
| ---------------- | -------------- | ------------------------------------------------------------------------------------------------------ |
| `fleet-steady`   | Slow model     | Follows our win model, but its 5-minute average, so one basket does not move it.                       |
| `fleet-momentum` | Scoring runs   | Buys the team on a 7-point run when the price has not caught up yet.                                   |
| `fleet-fade`     | Fade the swing | Buys the other side when the price jumps much further than the model in 5 minutes, periods 1 to 3.     |
| `fleet-closer`   | Late game      | Trades only the last 6 minutes and overtime, toward the model, which knows most then.                  |
| `fleet-anchor`   | Pregame anchor | In the first half, holds the price halfway between our model and the price it first saw after tip-off. |

Parameters (each a constant in its strategy file, each covered by a test):

- **fleet-steady.** Needs at least 3 model readings in the last 300 s. `target` = their mean.
  Acts when `|target - price| > 0.06` and the live model is on the same side of the price by more
  than 0.04. Buys the side toward `target`, 30 mUSDC, `maxPrice` = side target − 0.015. Own
  spacing 180 s per market.
- **fleet-momentum.** Run = change of `homeScore - awayScore` over the readings of the last 240 s
  (needs one at least 180 s old). Acts when `|run| >= 7`, the side price rose less than 0.02 over
  the same readings, regulation seconds left > 120 (or the period is 1 to 3), and the side model
  ≥ side price (it never buys past the model by more than the clamp). 20 mUSDC, `maxPrice` = min
  (side model + 0.04, side price + 0.03). Own spacing 240 s.
- **fleet-fade.** Periods 1 to 3. Move = price change over the readings of the last 300 s (needs
  one at least 240 s old), model move likewise. Acts when `|move| >= 0.07` and the model moved the
  same way by at most half of it (or the other way). Buys the side the price moved away from, 20
  mUSDC, `maxPrice` = that side's model chance (never pays more than the model gives). Own
  spacing 300 s.
- **fleet-closer.** Period ≥ 4 with regulation seconds left ≤ 360, or overtime. Acts when
  `|model - price| > 0.03`. Toward the model, 40 mUSDC, `maxPrice` = side model − 0.01. Own
  spacing 60 s.
- **fleet-anchor.** Periods 1 and 2. `anchor` = the first price it saw on this market after
  tip-off. `target` = (anchor + model) / 2. Acts when `|target - price| > 0.08`. Toward `target`,
  25 mUSDC, `maxPrice` = side target. Own spacing 300 s.

Kit caps per agent (`runConfig`): `perSwap` 40, `perGame` 400, `swapsPerGame` 15, slippage 200
bps, interval 20 s. All under the kit ceilings (100 / 2,000 / 60).

### 3.3 Where they disagree, on purpose

Momentum chases a run, fade sells a swing the model does not share, anchor leans on the opening
price early, steady and closer lean on the model. `horagon:bot` pulls toward the model's last 8
readings. That is the price discovery the board then measures. What stops it turning into a loop
is section 3.4, not the strategies.

### 3.4 Coordinator: fleet-wide gates (`coordinator.ts`)

The coordinator wraps each strategy's `decide`. It returns `null` (logged as `held <reason>`)
when any gate holds, and otherwise clamps the call. After each `round()` it records every
decision whose status is `confirmed`, `unknown`, `sending` or `dry-run` as a fleet swap.

1. **Kill switch.** `FLEET_LIVE` must be `1` for live mode (else every runner is dry run), and
   the file `$FLEET_HOME/STOP` holds every agent at the next tick while it exists. `systemctl
   --user stop horagon-fleet` ends the process after the round in flight.
2. **Market spacing.** At most one fleet swap per market per 180 s, whichever agent sends it.
   `horagon:bot` steps back 90 s after any other wallet's swap (`AGENT_FAN_LAG_SECS`, unchanged),
   so this leaves it at least 90 s of every 180 s on each market.
3. **No ping-pong.** A fleet agent does not buy side X of a market within 600 s of another fleet
   agent buying the other side there.
4. **Fan courtesy.** No fleet swap on a market within 90 s of a fan's swap there (the same 90 s
   `horagon:bot` gives fans). Read from `GET /games/{id}/swaps?limit=100` (`by.kind === 'fan'`),
   cached 10 s. A failed read holds the market for that tick, and so does a full page whose
   oldest swap is still inside the 150 s window (an older fan or bot swap may be cut off).
   - **4b. Bot courtesy** (added in review). No fleet swap against the way `horagon:bot` last
     pushed a market's price within 150 s of its swap there, read from the same response
     (`by.kind === 'reference-agent'`). The bot's anomaly watch disables a market when the gap to
     the model grows with no other trade stored within 120 s; this keeps fleet trades out of that
     window. A swap the same way as the bot's passes.
   - **4c. Clutch reserve** (added in review). No fleet swap while the Clutch Window's team
     reserve is in the pool: a team agent never trades against team liquidity, and the reserve's
     figures carry no fleet trade. Read from the chain first, the attestor's LpPosition
     `["lp", market, attestor]` with shares > 0 at confirmed (the attestor is the one `attestor`
     entry of docs/metrics-wallets.json; the fleet refuses to start without it), then
     `clutch.state === 'active'` in `GET /games/{id}`. The API shows a `pending` row as no clutch
     from before the deposit is sent until it is confirmed, which the chain read covers. A failed
     read holds.
5. **Fleet per-game cap.** All fleet agents together: at most 30 swaps and 900 mUSDC per market.
6. **Per-agent night cap.** Per ET night (`etNight` of the send time, from the ledger): at most 40
   swaps and 800 mUSDC per agent.
7. **Depth clamp.** `usdc` ≤ 3% of `market.liquidityUsdc`, and `maxPrice` ≤ side price + 0.03, so
   one fleet swap moves a price at most 3 points; the kit's `sizeBuy` sizes down to meet it, or
   skips under 1 mUSDC.

Effect on `horagon:bot` (checked against `apps/keeper/src/agent`): it reads other wallets' swaps
from the DB (`lastOtherTrades`, any wallet but its own) and from the chain (newest signatures not
its own), and waits 90 s after one. Fleet swaps count as "another wallet", so on a market the
fleet trades, the bot trades in the 90 s gaps that gate 2 guarantees. Its rate on such a market
can fall by up to about half; its rules, caps, pacing and anomaly check are unchanged, and its own
swaps still pull the price toward the model between fleet swaps. Accepted: no keeper change. If
the bot's swap count on the first fleet night falls by more than half, the lead raises gate 2 to
240 s (an env var, `FLEET_MARKET_GAP_SECS`), not the bot's lag.

### 3.5 Funding (`funding.ts`)

Fleet agents pay their own fees and token-account rent: the sponsor allows only the `horagon:bot`
memo and refuses a transaction with an agent memo (`packages/api/src/sponsor/validate.ts`), so
the fleet never uses it.

- **mUSDC.** Through the app's own faucet flow (`HoragonClient.faucet`, `POST /api/v1/faucet`,
  1,000 mUSDC per wallet per hour). An agent tops up when its balance (from `portfolio`) is under
  400 mUSDC, at most once per 65 min per agent and at most 2 faucet calls per hour for the whole
  fleet (the API also caps 5 claims per hour per IP, and the VPS is one IP). Winnings come back
  through the kit's own claim pass (every 10 min live, `sponsored: false`).
- **SOL.** At start and every hour, an agent under 0.1 SOL asks the devnet airdrop for 1 SOL
  (`requestAirdrop`), logging and moving on when it is refused (429 is common). Need per agent:
  about 0.005 SOL of rent per market traded (YES or NO account, kept after claims) and 5,000
  lamports per swap, so about 0.05 SOL a night; 0.5 SOL lasts to the end of the window.
- **When the airdrop is refused, the operator funds by hand.** The AI lead never moves funds. The
  human operator, on their own machine with a team wallet that holds devnet SOL:

  ```sh
  solana transfer --url devnet --keypair <path to that team wallet's key> \
    <fleet pubkey> 0.5 --allow-unfunded-recipient
  ```

  once per fleet pubkey (2.5 SOL for five), then `solana balance --url devnet <fleet pubkey>`.
  Transfers between team wallets change no count (both are team).

### 3.6 Start checks (`main.ts`), dry run or live

In order, any failure logs one line naming it and exits 0 (systemd `Restart=on-failure` leaves a
clean exit down): `FLEET_ENABLED=1`; the RPC passes `checkRpcUrl` and `checkCluster` (devnet
genesis); every key in `FLEET_HOME/keys` loads; the repo's `docs/fleet-wallets.json` names every
fleet pubkey for its agent, and every pubkey it names is a team wallet of
`docs/metrics-wallets.json` (`listing.ts`; an agent that is not listed never starts, dry run
included, exactly like `apps/keeper/src/agent/listing.ts`); each name
takes its kit lock (`lockAgent`). Keys are read from disk and never printed; only public keys
are logged.

Added in review: live (`FLEET_LIVE=1`), every fleet pubkey must also be in GET /agents
`fleetWallets`, the list the public API was built with, or the fleet refuses; it re-reads that list
hourly and holds every agent while a key is off it, since the site would show such a wallet as an
outside agent. The re-check fails closed: a read that fails, or an API build without GET /agents
(a 404), holds every agent too, and while held the list is re-read every 2 minutes. A start check
that failed on a network read (the genesis read, the public list; a 429 or a 5xx, not a 404)
exits 75 instead of 0, so `Restart=on-failure` tries again.

### 3.7 Environment (`.env.fleet` on the VPS, read by the unit)

| Var                     | Default                          | Meaning                                       |
| ----------------------- | -------------------------------- | --------------------------------------------- |
| `FLEET_ENABLED`         | unset                            | `1` to run at all                             |
| `FLEET_LIVE`            | unset                            | `1` to send; otherwise every agent is dry run |
| `FLEET_HOME`            | `~/.horagon-fleet`               | keys/, ledgers, locks, STOP                   |
| `FLEET_RPC_URL`         | `https://api.devnet.solana.com`  | the fleet's own RPC, never the keeper's       |
| `FLEET_API_URL`         | `https://www.horagon.xyz/api/v1` |                                               |
| `FLEET_AGENTS`          | all five                         | comma list, to run a subset                   |
| `FLEET_MARKET_GAP_SECS` | 180                              | gate 2                                        |

### 3.8 Lane A tests

- Each strategy: unit tests on hand-built input sequences (acts, holds, its spacing), and a
  replay over the kit's bundled fixtures (`replay`, `loadRecordedGames`) that runs without error
  and stays within its caps.
- Coordinator: each gate (spacing, ping-pong, fan courtesy, both caps, clamp, STOP file, dry run
  without `FLEET_LIVE`), with an in-memory ledger and fake clock.
- Listing: named and a team wallet (any role), not named, named as another agent, a fleet file
  naming a pubkey that is not a team wallet (lists nobody), unreadable or broken files.
- Funding: the per-agent and fleet-wide faucet limits; the airdrop refusal is logged, not fatal.
- Main: a full tick with fake API and connection, dry run, five agents, sends nothing.
- Memory: a 500-tick fake run whose retained state does not grow (memories trimmed).

## 4. Lane B: API, proof strip, chain tape, agents board

### 4.1 Data (`packages/db/src/proof.ts`, new; exported from `src/index.ts`)

All reads; NBA league only (Practice never counts); winner and any other kind for swaps.

- `proofCounts(db)`: winner markets with `create_sig` (created) and `finalize_sig` (final), the
  same numbers as `countMarkets`; counts of `create_sig`, `halt_sig`, `propose_sig`,
  `finalize_sig`, `recycle_sig` over NBA markets; distinct ET nights of `games.scheduled_tipoff`
  among NBA games with a created market, and the first and newest such night.
- `swapsByWallet(db)`: one row per wallet over NBA markets: `swaps` (distinct sig), `volume`
  (sum `usdc_amount`, bigint), `bot_memo` (bool_or), `agent_name` (newest non-null), `first`,
  `last` block time, `games` (distinct game ids). Grouped in SQL, so it stays small as swaps grow.
- `walletBlockTimes(db, wallets)`: block times for the bot rate rule, asked only for wallets that
  are not team and have no bot memo (few).
- `latestChainEvents(db, limit)`: the newest `limit` swaps (trades joined to markets and games:
  sig, block time, wallet, direction, usdc, agent_name, game id, home, away) merged with result
  proposals (`propose_sig`, `proposed_at`) and finals (`finalize_sig`, `finalized_at`, outcome;
  null unless the game was played, so a postponed game names no winner), newest first. Creates and halts have no stored time, so they are counted, not taped.
- `calibrationRows(db)`: for every swap by an agent wallet (caller passes the wallets) on a
  winner market whose outcome is final (`finalize_sig` not null, outcome `yes` or `no`) and whose
  game was played (`games.status` final): the newest price point more than 3 s before the block
  time (within 30 s), the oldest price point after it (within 30 s), and whether any other trade
  on that market falls between those two points or up to 3 s after the second (then the swap is
  not scored). Two `LATERAL` subqueries on `price_points` (primary key market, ts)
  and one `EXISTS` on `trades` (`trades_market_time_idx`).

Tests: `packages/db/test/proof.test.ts` on the pglite harness (`test/support`).

### 4.2 Classification (`packages/api/src/proof.ts`, new)

Each wallet once, in this order (the count's order with the agents picked out of team and bot):
reference agent (`REFERENCE_AGENT_WALLET`) → fleet agent (`FLEET_WALLETS`) → other team
(`TEAM_WALLETS`) → outside agent (a bot-memo wallet with an agent name) → bot (bot memo, or 20
swaps within 300 s over all NBA markets, `isRateBot`) → fan. Labelled everywhere as a live
display; `node scripts/count-fans.mjs` is the official count.

### 4.3 `GET /api/v1/proof` (cache `s-maxage=60, stale-while-revalidate=60`)

Zod in `packages/sdk/src/schemas.ts` (`ProofSchema`, `ProofEventSchema`), client method
`proof()` in the SDK client.

```ts
{
  asOf: number,                                  // unix seconds
  markets: { created: number, final: number },   // NBA winner markets, as /record
  nights: { count: number, first: string | null, last: string | null }, // ET dates
  txs: {
    total: number,                               // creates + halts + proposals + finals + recycles + swaps
    creates: number, halts: number, proposals: number, finals: number, recycles: number,
    swaps: number,
  },
  swaps: {                                       // sums to txs.swaps
    referenceAgent: number, fleet: number, outsideAgents: number,
    otherTeam: number, bots: number, fans: number,
  },
  volumeUsdc: { total: string, agents: string, fans: string }, // decimal strings, formatAmount
  fans: { wallets: number },                     // wallets with a swap that class as fan here
  agents: { trading: number, fleet: number, outside: number }, // trading: agent wallets with a swap in the last 7 days
  tape: ProofEvent[],                            // newest first, at most 12
}
ProofEvent = {
  sig: string, ts: number, gameId: string, home: string, away: string,
  kind: 'swap' | 'propose' | 'finalize',
  actor: { kind: 'fan' | 'reference-agent' | 'fleet-agent' | 'outside-agent' | 'bot' | 'team' | 'keeper',
           name: string | null, wallet: string | null },
  side: 'home' | 'away' | null,                  // swaps: the side bought or sold
  action: 'bought' | 'sold' | 'swapped' | null,
  usdc: string | null,
  outcome: 'home' | 'away' | null,               // propose/finalize: who won
}
```

### 4.4 `GET /api/v1/agents` (cache `s-maxage=300, stale-while-revalidate=300`)

```ts
{
  asOf: number,
  method: 'brier-before-after-v1',
  agents: Array<{
    wallet: string,
    name: string,                                 // 'horagon:bot', a fleet name, or the outside agent's memo name
    kind: 'reference-agent' | 'fleet-agent' | 'outside-agent',
    title: string | null, strategy: string | null, // FLEET_AGENTS / the bot's fixed line; null for outside agents
    swaps: number, games: number, volumeUsdc: string,
    firstTs: number, lastTs: number,
    calibration: { scored: number, brierBefore: number | null, brierAfter: number | null },
  }>,
}
```

Order: `horagon:bot`, then the fleet in `FLEET_AGENTS` order, then outside agents by first swap.
Never sorted by a score. Fleet agents listed but with no swap yet are shown with zeros. The
bot's strategy line (exact): "Trades toward our win model, the average of its last 8 readings
before the 4th quarter."

### 4.5 Calibration math

For one swap on a winner market with a final result, of a game that was played (`games.status`
final: a postponed game's market resolves `no` with no winner, and is not scored): `y` = 1 if the
home team won, else 0. `b` = the nearest sampled YES price more than 3 s before the swap (within
30 s), `a` = the nearest after it (within 30 s), and no other trade on that market between them,
or up to 3 s after `a` (otherwise the swap is not scored: the move would not be its own). The 3 s
margin is there because the indexer stamps a price point with its pass's start time, before its
account read returns, so a point may already hold a swap that landed just after its stamp. The swap's Brier scores are `(b − y)²` before and
`(a − y)²` after. Per agent, `brierBefore` and `brierAfter` are their means over its scored
swaps, rounded to 3 decimals; `scored` is how many. Lower is closer to what happened; 0.25 is
what a 50/50 price scores. `brierAfter < brierBefore` means its swaps moved prices toward the
result, on average.

Worked example. Home team won (`y` = 1). Swap 1 bought home: 0.40 → 0.43, before 0.3600, after
0.3249. Swap 2 bought away: 0.43 → 0.41, before 0.3249, after 0.3481. `brierBefore` = (0.3600 +
0.3249) / 2 = 0.342, `brierAfter` = (0.3249 + 0.3481) / 2 = 0.337, `scored` = 2: on net, its
swaps moved the price toward the result.

Board copy for the column (exact): heading "Calibration", cell "0.342 → 0.337" with "2 swaps
scored" under it, and under the table: "Calibration is a measurement, not a ranking: the Brier
score of the market price just before and just after each of the agent's swaps, against the
final result, on settled games. Lower is closer to what happened; a 50/50 price scores 0.250.
Swaps that another trade overlapped are not scored. No prize, no ranking, no profit board." A
cell with nothing scored reads "Not scored yet".

### 4.6 Home: proof strip and chain tape

`apps/web/app/page.tsx`: a new `<ProofStrip>` then `<ChainTape>` right after `FirstScreenFrame`
and before `#tonight`, in every state. Both are server components with no client module (zero
first-load bytes; `node apps/web/scripts/size.mjs` must stay green for `/` at ≤ 200,000 bytes).
Data: `peekProof()` in `lib/server/api.ts`, a `peekCache` like `peekRecord` (fresh 60 s, stale 10
min, fail 30 s), warmed in `instrumentation.ts` next to `warmRecord`. Peeked, never awaited: a
cold process renders the cold line below, in a box sized to its line (the strip is rendered once
on the server, never swapped in, so a reserved height would only leave an empty panel), and the
next load has numbers. The background read has its own 10 s bound, not the page's: a read that
lands after the page stopped waiting still fills the cache.

Layout: the page's `ledger` grid, `max-w-6xl px-4`. Strip: a hairline-ruled row of six cells (2
columns at 375 px, 3 at md, 6 at lg), each a mono numeral (`tabular-nums`, Space Grotesk for the
label), the whole cell a plain `<a>` to its source; brass only for focus, ink for numbers. Tape:
8 rows, mono 12, one line each, each row a plain `<a>` to the transaction on Solana Explorer
(`?cluster=devnet`). No animation, no ticker motion; `prefers-reduced-motion` has nothing to
reduce.

Exact copy (numbers with thousands separators; `{n}` replaced; singular when 1):

- Eyebrow: "On chain so far" and, right-aligned, "Read {HH:MM} UTC".
- Cell 1, link `/verify`: "{final}" / "results final on chain" / "of {created} markets created".
- Cell 2, link `/agent`: "{txs.swaps}" / "swaps" / "{agentSwaps} by disclosed agents · {fans} by
  fans" (`agentSwaps` = referenceAgent + fleet + outsideAgents; "1 by a fan" when 1).
- Cell 3, link `/agent`: "{volume.total} mUSDC" / "play-money volume" / "{volume.fans} from fans".
- Cell 4, link `/agent`: "{agents.trading}" / "agents trading" / "{fleet} Horagon fleet · 1
  reference · {outside} outside" (the 7-day window is said in a `title`: "with a swap in the last
  7 days").
- Cell 5, link `/nights/{nights.last}`: "{nights.count}" / "NBA nights run" / "since
  {nights.first as 'Nov 27'} ET".
- Cell 6, link to the program on Solana Explorer: "{txs.total}" / "transactions" / "creates,
  swaps, halts and results".
- Under the strip (12 px, ink-muted): "Agents are disclosed: Horagon's own are team wallets,
  outside ones declare themselves bots. Neither ever counts as a fan. The official fan count is
  node scripts/count-fans.mjs." with "node scripts/count-fans.mjs" linking to
  `docs/metrics.md` on the repository.
- Tape heading: "Latest on chain"; link at its right: "Every agent →" to `/agent`.
- Tape row, swap: "{HH:MM} UTC · {away} @ {home} · {actor} {bought|sold} {team} · {usdc} mUSDC".
  Actor: fan → "A fan"; reference agent → "horagon:bot"; fleet → "{name} (Horagon agent)";
  outside agent → "{name} (outside agent)"; bot → "A bot"; other team → "A team wallet".
- Tape row, proposal: "{HH:MM} UTC · {away} @ {home} · Result proposed on chain: {team} won".
- Tape row, final: "{HH:MM} UTC · {away} @ {home} · Result final on chain: {team} won".
- Cold line (no proof read yet): "On-chain counts are loading. Every result is checkable at
  /verify." with "/verify" a link.

Never shown: a fan wallet count larger than the API's `fans.wallets`, any total that mixes fleet
swaps into fans, or anything the copy rules forbid (no exclamation mark, none of the banned
words the web copy tests already list, times in UTC or ET only).

### 4.7 `/agent`: the agents board

`app/agent/page.tsx` loads `/agents` with `within(…, 1500)` around a shared `peekCache` read
(fresh 60 s, stale 10 min, fail 30 s, the read itself bounded at 10 s), so one read runs at a time
and a late answer is kept for the next visitor, and renders a
server `<AgentsBoard>` above the existing `AgentView` text (which stays, retitled "How
horagon:bot works"). Title "Agents"; description "Every agent that trades Horagon's markets:
Horagon's reference bot, its fleet, and outside agents. What each does, and how close its trades
moved prices to the result." Columns: Agent (name, then "Horagon reference" / "Horagon fleet" /
"Outside agent" and the wallet as a short explorer link), Strategy (title + one-liner; outside:
"Self-declared; see its swaps"; a fleet wallet whose swaps carry no roster name: "Horagon fleet
agent; its swaps name no strategy"), Swaps, Games, Volume (mUSDC), Calibration (4.5). At 375 px each
agent is a stacked card, no sideways scroll. A late or failed read shows "The board did not load
in time. Reload to try again." and the rest of the page. The page `title` becomes "Agents".

### 4.8 Copy that the fleet makes untrue (lane B fixes, same PR)

With fleet swaps on a market, these say or imply that `horagon:bot` was the only non-fan trader:

- `apps/web/lib/server/hero.ts` (the "Every move on this dial was our disclosed bot's" and
  "Our disclosed bot made {agent} of the {n} calls" lines): name the fleet when `others` includes
  fleet swaps ("…; Horagon's fleet agents made {k}"). Needs the night's fleet count: add
  `fleet` to the night game's activity in `packages/api/src/nights.ts` and its schema, optional
  field.
- `apps/web/lib/agent.ts` (lines that say "our disclosed bot set this price"): "our disclosed
  agents" when fleet swaps are present on that game.
- `apps/web/components/agent-view.tsx` ("One disclosed Horagon wallet trades…"): stays true of
  the bot, now under the heading "How horagon:bot works".
- `docs/agents.md`: the intro ("so far one disclosed agent") and "Be clear about the table" now
  name the fleet; "See your agent" mentions `/agent` and `/api/v1/agents`; the "What this is not"
  list keeps "No prizes and no ranking" and adds: "The /agent board shows a calibration
  measurement, in a fixed order, never a profit or a rank."
- `README.md`: one paragraph on the fleet with its five wallets (after the lead appends them),
  and a line in "What we are not claiming": the fleet's swaps are ours, labelled, and counted as
  team.
- `packages/mcp/src/format.ts`: out of scope (cut, section 9); fleet swaps classify as team there
  already.

### 4.9 Lane B files

```
packages/db/src/proof.ts (new), packages/db/src/index.ts, packages/db/test/proof.test.ts (new)
packages/sdk/src/schemas.ts, packages/sdk/src/client/* (proof(), agents()), packages/sdk/test/*
packages/api/src/proof.ts (new), packages/api/src/agents-board.ts (new), packages/api/src/app.ts,
packages/api/src/nights.ts, packages/api/test/proof.test.ts, agents-board.test.ts, nights tests
apps/web/app/page.tsx, apps/web/app/agent/page.tsx, apps/web/instrumentation.ts,
apps/web/lib/server/api.ts, apps/web/lib/server/initial.ts, apps/web/lib/server/hero.ts,
apps/web/lib/agent.ts, apps/web/lib/proof.ts (new: pure copy and formatting),
apps/web/components/proof-strip.tsx, chain-tape.tsx, agents-board.tsx (new),
apps/web/components/agent-view.tsx, apps/web/test/* (new and updated), apps/web/test/fixtures/api/*
docs/agents.md, README.md
```

Lane B does not touch `packages/api/src/activity.ts` or `team-wallets.ts` (foundation), anything
under `apps/fleet`, `apps/keeper`, `ops/`, `docs/runbook.md`, `docs/deploy.md` or
`pnpm-lock.yaml`, and adds no dependency.

### 4.10 Lane B tests

- db: each query on pglite with Practice rows that must not count, a recycled market, a swap
  with overlapping trades (not scored), price points outside 30 s (not scored).
- api: classification order (a fleet wallet with a bot memo is fleet, never bot or fan; a team
  wallet is never a fan; rate bot), `/proof` sums (`swaps.*` sums to `txs.swaps`), cache headers,
  `/agents` order and the worked example of 4.5 exactly.
- web: strip and tape render the exact copy above from a fixture, singular forms, the cold line,
  no client module on `/` (size gate), the board at 375 px as cards, the not-loaded state, and a
  copy-rules test over the new components (no exclamation mark, no banned word).

## 5. Fan count protection, checked end to end

| Reader                              | How a fleet wallet is treated                                                |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| `scripts/count-fans.mjs` (official) | Team (listed pubkey); role `team-burner`, so the pre-registered check passes |
| `packages/api` game activity, swaps | Team (others); named via its memo; never in `fans`                           |
| `packages/api` `/proof`, `/agents`  | Fleet agent (`docs/fleet-wallets.json`); never fan                           |
| `packages/mcp` classify             | Team (bundled JSON)                                                          |
| `packages/agent-kit` CLI            | Refused as a key: the kit is for outside agents                              |
| Bot memo on every fleet swap        | Bot rule (a) as well, should a listing ever be missed                        |

## 6. Timeline

Code complete and reviewed by about 2026-12-02 17:00Z; the lead deploys before 23:00Z; first
tip-off of ET 12-02 is about 00:00Z 12-03. Lane B ships first (the strip is worth having with
today's numbers even if the fleet slips); the fleet goes dry run for the first games of ET 12-02,
then live once the dry-run log looks right.

## 7. Deploy steps for the lead

1. Merge both lanes; run the gate (`pnpm install --frozen-lockfile && pnpm format && pnpm lint &&
   pnpm typecheck && pnpm turbo run test --force --concurrency=1 && pnpm build && node
   apps/web/scripts/size.mjs`).
2. Web deploy (Vercel, as today). `/proof` and `/agents` go live with no fleet yet.
3. Keeper deploy: `bash ops/deploy-keeper.sh` (installs and builds the fleet, copies
   `horagon-fleet.service`, starts nothing new).
4. On the VPS, as `horagon`, keys: `cd ~/horagon/apps/fleet && FLEET_HOME=~/.horagon-fleet
   corepack pnpm keygen`. It prints five `<name> <pubkey>` lines; keys stay in
   `~/.horagon-fleet/keys` (mode 0600). Never copy them off the VPS.
5. Locally: append five entries to the END of `docs/metrics-wallets.json`
   (`{ "pubkey": …, "role": "team-burner", "addedAt": "<UTC date>" }`) and name them in
   `docs/fleet-wallets.json` (`{ "name": "<fleet name>", "pubkey": … }`), run `node
   scripts/count-fans.mjs --check-wallets --previous <the previous file>` (append-only check),
   `node scripts/check-fleet-wallets.mjs`, the gate, commit, and deploy web and ship both files to
   the VPS so the API names them and the VPS repo lists them. This commit must be public before
   step 8.
6. `.env.fleet` on the VPS (operator): `FLEET_ENABLED=1`, no `FLEET_LIVE`, `FLEET_RPC_URL`.
   Funding: `systemctl --user start horagon-fleet` funds at start; if the airdrop is refused,
   the operator runs section 3.5's transfer.
7. Dry run through at least one live game: `journalctl --user -u horagon-fleet` shows each agent's
   calls and holds, `would send` lines only, RSS under 200 MB.
8. Live: add `FLEET_LIVE=1`, `systemctl --user restart horagon-fleet`. Watch the first swaps on
   `/agent` and a game page (named "Horagon agent").
9. Kill switch: `touch ~/.horagon-fleet/STOP` (holds every agent next tick) or `systemctl --user
   stop horagon-fleet`.

## 8. Risks

| Risk                                              | Mitigation                                                                                        |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| A fleet wallet trades before it is listed         | Start check refuses an unlisted key, dry run included; deploy step 5 before step 8                |
| Fleet swaps read as fans                          | Team listing + bot memo + classification tests in api, db, web; copy says "Horagon agent"         |
| `horagon:bot` is crowded out                      | 180 s fleet spacing per market leaves 90 s gaps; watch its swap count; raise the gap, not its lag |
| Agents trade against each other in loops          | Spacing, 600 s no ping-pong, fleet per-game cap 30 swaps / 900 mUSDC, per-agent night cap         |
| Thin pools late in games                          | 3% of `L_eff` and 3-point price clamp per swap; kit's 120 s end buffer                            |
| Fans' own moves get faded at once                 | 90 s fan courtesy, as the bot                                                                     |
| Faucet or airdrop refused                         | Hourly retries within limits; operator SOL transfer step; agents with no balance just skip        |
| VPS memory (about 2 GB free)                      | One process, shared client and cache, `MemoryMax=256M`, RSS logged                                |
| `/proof` query cost as swaps grow                 | Grouped in SQL, cached 60 s at the edge and peeked in-process; `/agents` cached 300 s             |
| Home page weight                                  | Server components only; size gate                                                                 |
| A metric reads better than the truth              | Numbers only from the API; fans shown even when 1; the count script named under the strip         |
| JSON import of the wallets file in the web bundle | Verified by `pnpm build` in the foundation commit                                                 |
| Calibration read as a ranking                     | Fixed order, "a measurement, not a ranking" under the table, `docs/agents.md` wording             |

## 9. Cut from scope

- A remote kill switch through `/api/v1/flags`: the STOP file and systemd do the job without
  touching the shared flags list.
- Fleet trading on Practice: never (the Practice page tells players no one else trades it).
- Liquidity agents: the kit only swaps; the Clutch Window already adds team liquidity late.
- Creates and halts in the chain tape: their times are not stored (counted in the strip only).
- Team liquidity (Clutch Window) events in the strip or tape: left to that feature's own surfaces.
- MCP copy about agents (`packages/mcp/src/format.ts`): fleet swaps already classify as team.
- Any change to `horagon:bot` or `apps/keeper`.
