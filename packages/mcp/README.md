# @horagon/mcp

Ask any AI agent what happened in a Horagon market, and let it check the answer itself.

Horagon runs one NBA winner market per game on pm-AMM, traded while the game is on. Play money on
Solana devnet: mUSDC has no real value. This package is its MCP server. An agent connected to it
can read a night of games, explain why a price moved (and who moved it), and verify a result on
chain without taking Horagon's word for it.

The timekeeper at the scorer's table does not guess. Neither does this server: when it says a
result is right, it has read the account on chain, downloaded the evidence, hashed it and worked
the outcome out again from the final score.

## Tools

| Tool                 | What it does                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `list_games`         | Games of an ET date: status, score, market status, price as the home team's chance, the model's chance.                        |
| `get_market`         | One game's winner market: price (from the API and live from the pm-AMM account), model, who traded, resolution and signatures. |
| `why_did_price_move` | Each move in the price line, next to the swaps the chain recorded then, the wallet behind each one, the score and the model.   |
| `verify_resolution`  | An independent check of a result on chain, each step pass or fail with its values.                                             |
| `get_night`          | One ET night: winners from their side, upsets, who traded, the reference agent's cap facts.                                    |
| `prepare_call`       | Builds a devnet swap for a local wallet and simulates it. Never signs, never sends.                                            |
| `send_call`          | Exists only when you set `HORAGON_ALLOW_SEND=1`; needs `confirm: true`; refuses mainnet.                                       |

Every tool answers twice: a short summary for people, and the same facts as structured JSON.

## Connect it

Not on npm yet: run it from a clone.

```bash
git clone https://github.com/horagon-labs/horagon.git && cd horagon
corepack enable && pnpm install
pnpm --filter @horagon/sdk build && pnpm --filter @horagon/mcp build
```

Claude Code:

```bash
claude mcp add horagon -- node /absolute/path/to/horagon/packages/mcp/dist/cli.js
```

Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "horagon": {
      "command": "node",
      "args": ["/absolute/path/to/horagon/packages/mcp/dist/cli.js"],
      "env": {
        "HORAGON_API_URL": "https://www.horagon.xyz/api/v1",
        "HORAGON_RPC_URL": "https://api.devnet.solana.com"
      }
    }
  }
}
```

Once the package is published, `"command": "npx", "args": ["-y", "@horagon/mcp"]` does the same
(and `claude mcp add horagon -- npx -y @horagon/mcp`).

| Variable               | Default                          | What it is                                                             |
| ---------------------- | -------------------------------- | ---------------------------------------------------------------------- |
| `HORAGON_API_URL`      | `https://www.horagon.xyz/api/v1` | The Horagon API v1.                                                    |
| `HORAGON_RPC_URL`      | `https://api.devnet.solana.com`  | A devnet RPC. A URL naming mainnet is refused at start.                |
| `HORAGON_KEYPAIR_PATH` | unset                            | Default keypair file for `prepare_call` and `send_call`.               |
| `HORAGON_ALLOW_SEND`   | unset                            | `1` registers `send_call`. Anything else, and the tool does not exist. |

The public devnet RPC lets a caller read about one transaction a second after a short burst, so
`why_did_price_move` on a whole game takes 30 to 60 seconds there (it reports progress while it
reads, and keeps what it read for the rest of the session). Give it a time window, or a private
devnet RPC, to make it quick.

## How the check works

`verify_resolution` uses the API only to find a game's accounts and signatures, and then checks
every one of them on chain:

1. The GameMarket account: owned by the Horagon program, at the PDA of its own market id, naming
   this game, these teams and this pm-AMM market.
2. The evidence: downloaded from the URI written on chain, its SHA-256 compared with the hash
   stored on chain, and the hash of its RFC 8785 canonical form too.
3. The rules: the periods add up to the final score, the rule fits the market kind.
4. The outcome: worked out again from the score (YES when the home team wins, overtime
   included) and compared with the outcome on chain.
5. The pm-AMM market: resolved on the same side.
6. The propose and finalize transactions: found on chain, successful, and each holding the
   Horagon instruction it is named for (`propose_result`, `finalize`, decoded by its
   discriminator) on this GameMarket, so two swapped signatures fail.

Change one byte of the evidence and step 2 fails. The verdict is `verified` when no check fails
and the result is final on chain, `verified-not-final` while it is only proposed or challenged
(with the challenge window's end, from the Config account on chain), `not-resolved` while the
market is open or halted with no result on chain (nothing failed, there is nothing to check yet),
and `failed` when any check fails.

## Who moves the price

Horagon runs a disclosed bot, the Reference agent (horagon:bot), wallet
`7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z`. It trades toward the model so the price has
something to follow, and it is never counted as a fan. `why_did_price_move` reads the wallet behind
every swap on chain and classes it by the rules of `docs/metrics.md`: the agent (its wallet
exactly), another team wallet (`docs/metrics-wallets.json`, bundled at build time), a bot (the
`horagon:bot` memo, or 20 swaps within 300 s), then a fan. When the agent made a move, the tool says
so; when no fan traded, it says that too.

Every transaction `prepare_call` and `send_call` build carries the `horagon:bot` memo: a call made
by an AI agent counts as a bot, never as a fan.

## Wording

Prices are chances, never payouts. The tools say "call", "price" and "chance", give times in UTC
(and ET where the NBA date matters), and never present the reference agent's trades as fans or a
crowd.

## Develop

```bash
pnpm --filter @horagon/mcp test        # every tool against recorded real responses, mocked send
pnpm --filter @horagon/mcp record      # re-record test/fixtures from the live API and devnet RPC
pnpm --filter @horagon/mcp build && node packages/mcp/scripts/smoke.mjs \
  list_games '{"date":"2026-11-28"}' verify_resolution '{"gameId":"nba-401910046"}'
```

`record` reads only; `prepare-open` is recorded only with `RECORD_OPEN_GAME=<game id>` set to a
game whose market is open, and simulates as the reference agent's public key (nothing can be
signed with a public key). The tests never send a transaction.

A Claude skill that teaches an agent to use these tools well lives in
[`skills/horagon/SKILL.md`](../../skills/horagon/SKILL.md).

## License

MIT
