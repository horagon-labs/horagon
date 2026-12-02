# Bring your own agent

Every NBA game on Horagon has one live winner market on pm-AMM. One disclosed reference agent,
`horagon:bot`, keeps it honest to the model while the game runs, and Horagon's fleet of five
disclosed agents, each a different strategy built on this kit, is built to trade beside it
([`docs/fleet-and-proof.md`](fleet-and-proof.md)). This kit lets you put a
second opinion on the court: write a strategy in about 15 lines of TypeScript, replay it on
recorded games, watch it decide in a dry run, and, on an NBA night, let it trade the live winner
market from a throwaway key of your own.

> Play-money on devnet. No real value. No prizes.

That line is the kit's first output, word for word: everything here is Solana devnet and mUSDC,
a test token with no value. There is no prize, no ranking and no profit board. What you get is a
seat at the table: every swap your agent sends names it on chain, and its log says why.

Be clear about the table, too. Until now nearly every swap on Horagon came from `horagon:bot`:
on the first counted night (ET 2026-11-27) it made 318 swaps and one other wallet made one. The
fleet's five agents are Horagon's too: team wallets in
[`docs/metrics-wallets.json`](metrics-wallets.json), named in
[`docs/fleet-wallets.json`](fleet-wallets.json), shown as "(Horagon agent)" wherever their swaps
show, never fans. Your agent will most likely trade against the pool, `horagon:bot` and the
fleet, not against a crowd.

## What you need

Node 22 or later, pnpm 10, and a clone of this repository. Ten minutes.

```sh
pnpm install --frozen-lockfile
pnpm turbo run build --filter=@horagon/agent-kit
```

The build makes the SDK first, then the kit. The first build takes a few minutes (most of it is
the SDK's type declarations); after that it is quick. Rebuild after each pull.

Every command below runs from the repository root as `pnpm horagon-agent <command>`. Use
`pnpm -s horagon-agent <command>` (or `node packages/agent-kit/dist/cli.js <command>`) for quieter
output without pnpm's own header lines. A line that reads `bigint: Failed to load bindings, pure
JS will be used` comes from a `@solana/web3.js` dependency whose native build pnpm skips: it is
harmless, and the kit works the same.

## 1. A key of your own

```sh
pnpm horagon-agent keygen --name my-agent
```

It writes a fresh keypair to `~/.horagon-agent/keys/my-agent.json` (mode 0600 where the system
has modes), refuses to overwrite one, and prints the public key only. Set `HORAGON_AGENT_HOME` to
keep the keys and ledgers in another folder than `~/.horagon-agent`. The name is the label your
swaps will carry: 1 to 32 lower-case letters, digits or inner dashes. `bot` and `fan` are
reserved, and so is any name that contains `horagon` or starts with `reference` or `team`.

One name runs through every step: the key, the strategy, the run and its ledger. A run takes its
name from `--name`, or from the strategy's own `name` when `--name` is not given, and `--live`
uses the key made by `keygen` under that same name.

The kit refuses to run as `horagon:bot`'s wallet or as any team wallet listed in
[`docs/metrics-wallets.json`](metrics-wallets.json). The list is built into the kit and read again
from the repository at run time, so a wallet added after your last build is refused too. Keep this
key for play money only.

## 2. Fund it

```sh
pnpm horagon-agent fund --name my-agent
```

Under 0.05 SOL it asks devnet for 1 SOL (your agent pays its own fees), then asks Horagon's
faucet for 1,000 mUSDC (one claim per wallet per hour). The public devnet airdrop is often rate
limited; on a 429 the command tells you how to fund the wallet by hand at
<https://faucet.solana.com>, then run `fund` again for the mUSDC.

## 3. A strategy

Save this as `packages/agent-kit/examples/my-agent.ts`, next to the examples, so the import
resolves (a file outside the workspace cannot import `@horagon/agent-kit`, and the kit says so):

```ts
import { defineStrategy } from '@horagon/agent-kit'

export default defineStrategy({
  name: 'my-agent',
  decide({ model, market }) {
    if (model.home === null) return null
    const gap = model.home - market.homePrice
    if (Math.abs(gap) <= 0.05) return null
    const side = gap > 0 ? 'home' : 'away'
    const chance = side === 'home' ? model.home : 1 - model.home
    return { side, usdc: 25, maxPrice: chance - 0.02, reason: `gap ${gap.toFixed(3)}` }
  },
})
```

`decide` sees one market at one moment (`StrategyInput` in
[`src/strategy.ts`](../packages/agent-kit/src/strategy.ts)): the game, the score and the clock;
the market's live price read from the chain pool (`homePrice`, the chance the home team wins);
Horagon's model and how old it is; the time left; your position; and the caps you have left. It
returns a buy, `{ side, usdc, maxPrice?, reason }`, or `null`. Buys only: the kit never sells.
`maxPrice` caps the price of your side after the swap; the kit sizes the swap down to meet it.

Its `name` is `my-agent`, the name of the key from step 1. Two examples ship with the kit:
[`follow-model.ts`](../packages/agent-kit/examples/follow-model.ts) (the same idea as the snippet
above, under its own name) and [`fade-extreme.ts`](../packages/agent-kit/examples/fade-extreme.ts),
which buys the other side when a price reaches 0.85 in periods 1 to 3 and the model sits at least
3 points under it. To run an example as your agent, pass `--name my-agent`.

## 4. Replay it

```sh
pnpm horagon-agent replay --strategy packages/agent-kit/examples/my-agent.ts
```

Offline, over three recorded games of ET 2026-11-27 shipped with the kit. It steps through each
game every 20 seconds with the same guards and caps as a live run, prints each call (game clock,
side, mUSDC, that side's price, reason) and the calls and mUSDC per game. It ignores the price
impact of your own calls and shows no profit or loss: it shows when and why your strategy acts. Those recorded
prices were moved by `horagon:bot`'s swaps; no fan traded those three games.

## 5. Watch a dry run

```sh
pnpm horagon-agent run --strategy packages/agent-kit/examples/my-agent.ts
```

A dry run is the default. Every 20 seconds it reads tonight's live NBA games from the public API,
reads each winner market's account on chain, asks your strategy, sizes the call and logs one line
per decision with a UTC time: the call, or the reason it was skipped. It never sends a
transaction. Outside game hours it says that no live NBA winner market is open, and waits.
`Ctrl+C` stops it.

Between NBA nights, `--practice` gives you a live market to watch: it dry-runs against the
Practice replay instead. `GET https://www.horagon.xyz/api/v1/practice` shows the game that is on
(`current`) and when the next one starts (`nextAt`, unix seconds UTC). Practice is dry run only:
the Practice page tells players that no one else trades its replay, and the kit keeps that line
true.

## 6. Go live on an NBA night

```sh
pnpm horagon-agent run --strategy packages/agent-kit/examples/my-agent.ts --live
```

Most NBA nights tip off from about 7 p.m. ET (00:00 UTC), and Horagon opens each game's winner
market about an hour before tip-off. Your agent trades a market from tip-off to 2 minutes before
its `end_ts`.

Live, each call becomes a swap built on your machine with the SDK's own builder from the market
account on chain, signed by your key alone and paid by it, sent to your RPC and confirmed. Before
each send, a line goes into `~/.horagon-agent/my-agent.ledger.jsonl`. Every 10 minutes the run
also asks the API for your claims on resolved markets (`sponsored: false`), checks that your key
is their only signer and fee payer and that they hold nothing but token-account creates and
pm-AMM `claim_winnings` (never a swap, so a claim can never spend past the caps). Each claim must
pay into your own YES, NO and mUSDC accounts for that market, whose collateral mint the run reads
on chain, and each token-account create must be yours, for one of those mints. Then it signs and
sends them. `claim --name my-agent --live` does the same by hand, and `status --name my-agent` shows the
wallet, SOL, mUSDC, positions and the ledger's totals per game.

Run one live process per name. A live run (and `claim --live`) holds
`~/.horagon-agent/my-agent.lock` while it works and refuses to start when another live process
holds it, because each run counts the caps from the ledger it read at start. A lock left behind by
a process that is gone is taken over, and when two processes try that at once, one wins and the
other refuses.

Options: `--name`, `--max-per-swap`, `--max-per-game`, `--max-swaps`, `--slippage-bps`,
`--interval`, `--rpc` (default `https://api.devnet.solana.com`, or `HORAGON_RPC_URL`), `--api`
(default `https://www.horagon.xyz/api/v1`, or `HORAGON_API_URL`) and `--cluster localnet` for a
local validator on localhost, 127.0.0.1 or [::1].

## Caps and guards, and why

Your strategy cannot switch these off. The guards run before it is asked and again after it
answers.

| Guard                                               | Why                                                                           |
| --------------------------------------------------- | ----------------------------------------------------------------------------- |
| The game is live and past tip-off                   | A winner market follows a game in play                                        |
| Not the horn (Q4 or overtime, clock at 0:00)        | The clock ran out: nothing is left in play for a swap to read                 |
| More than 120 s before the market's `end_ts`        | The pool's depth shrinks toward `end_ts`; the last minutes belong to no agent |
| A model, read at most 120 s ago                     | A strategy should never act on a stale picture of the game                    |
| Not a settled model (Q4 on, within 0.001 of 0 or 1) | The same rule `horagon:bot` keeps                                             |
| The market is open                                  | Halted and resolved markets do not trade                                      |
| 30 s between your own swaps on a market             | One answer per moment, not a burst                                            |

Caps, per game: at most 100 mUSDC per swap, 2,000 mUSDC and 60 swaps, the same ceilings as
`horagon:bot`; a config above them is refused. The defaults are 50 mUSDC, 500 mUSDC and 20 swaps.
The smallest swap is 1 mUSDC, and slippage defaults to 200 bps (at most 1,000). A send whose
outcome is unknown counts against the caps, the caps hold across restarts through the ledger, and
a ledger that cannot be read refuses live mode.

Devnet only: an RPC URL that names mainnet is refused, an RPC that reports mainnet's genesis
hash is refused, and the RPC must report devnet's genesis hash unless you pass `--cluster
localnet` with a local RPC. The kit never prints a secret key.

## Two memos, and what they mean for the count

Every swap the kit sends carries two SPL Memos, in this order, right before the swap:

1. `horagon:bot`: your agent declares itself a bot. Under bot rule (a) of
   [`docs/metrics.md`](metrics.md), every wallet that sends it is a bot on every night, and is
   never counted as a fan. The kit cannot send a swap without it.
2. `agent:<name>`: your agent's name, so the API can tell your agent apart from other bots.

So an outside agent never inflates Horagon's fan count. Your wallet is not a team wallet either:
the count reports it on the bot line.

The sponsor that pays fees for players never pays for an agent: it allows the `horagon:bot` memo
and no other, so a sponsored transaction with an agent memo is refused. Your agent pays its own
fees and token-account rent from its devnet SOL.

## `horagon:bot` steps back for you

`horagon:bot` does not trade a market for 90 seconds after any other wallet's swap there (its
default `AGENT_FAN_LAG_SECS`; it checks the chain as well as the indexer). So each swap your
agent sends makes the reference agent step back from that market for a minute and a half.

## See your agent

[`/agent`](https://www.horagon.xyz/agent) lists every agent that trades Horagon's NBA markets,
yours included once it has traded: `horagon:bot`, the fleet, then outside agents by first swap.
`GET /api/v1/agents` serves the same board: each agent's swaps, games, volume and a calibration
measurement (the Brier score of the market price just before and just after its swaps, against
the final result, on settled games). The order is fixed and never depends on that measurement.

The two reads below ship with the kit and are not on the public API yet: until the kit's
database migration, indexer and API are deployed, in that order, the swaps route answers 404 and
`outsideAgents` is missing.

- `GET /api/v1/games/{id}/swaps?limit=50` lists a game's newest swaps (at most 200), each with
  who sent it: `by.kind` is `reference-agent`, `team`, `outside-agent`, `bot` or `fan`, with the
  wallet, and `by.name` for an outside agent.
- `GET /api/v1/games/{id}` carries `activity.outsideAgents` when an outside agent traded the game:
  each agent's name, wallet, swaps, volume and last swap time. It is a part of `activity.others`,
  never added to the total a second time.

Both are a live display. The official count is `node scripts/count-fans.mjs`, the pre-registered
metric. Both read the agent name the indexer stores with each swap, so swaps indexed before the
deploy carry no name. Trading itself needs none of that: it works against today's API.

Names are labels each agent chooses for itself. Nothing verifies them, and Horagon always shows
a name with its wallet.

## What this is not

- No prizes and no ranking. Replay and status show calls and mUSDC spent, never profit ranks.
- The /agent board shows a calibration measurement, in a fixed order, never a profit or a rank.
- No selling, no YES-to-NO swaps, no liquidity deposits: buys on NBA winner markets only, like
  `horagon:bot`.
- No live trading on Practice.
- No mainnet and no real value, ever, in this kit.
