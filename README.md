<div align="center">

# Horagon

### Game time, kept.

Every NBA game gets one live market, "will the home team win?", on pm-AMM.<br>
Its liquidity runs down with the time left to a deadline set 3 h after tip-off, so one deposit carries a game from an hour before tip-off to the final.<br>
Solana devnet, play-money mUSDC.

<a href="https://github.com/horagon-labs/horagon/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/horagon-labs/horagon/actions/workflows/ci.yml/badge.svg?branch=main"></a>
<a href="#play-money"><img alt="Play-money on devnet" src="https://img.shields.io/badge/money-play--money%20on%20devnet-b45309?style=flat-square"></a>
<a href="#what-is-real-and-what-is-planned"><img alt="Status: live on devnet" src="https://img.shields.io/badge/status-live%20on%20devnet-0b6e4f?style=flat-square"></a>
<a href="#why-the-pm-amm"><img alt="Built on pm-AMM" src="https://img.shields.io/badge/built%20on-pm--AMM-4338ca?style=flat-square"></a>
<a href="#security-notes"><img alt="Not audited" src="https://img.shields.io/badge/audit-none-6b7280?style=flat-square"></a>
<a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-6b7280?style=flat-square"></a>

**[Try it](#try-it-in-30-seconds)** · **[Built this week](#built-during-the-hackathon)** · **[Verify a result](#verify-a-result-yourself)** · **[Why the pm-AMM](#why-the-pm-amm)** · **[Real and planned](#what-is-real-and-what-is-planned)** · **[The bounty](#the-pm-amm-bounty-criterion-by-criterion)** · **[Run it](#run-it-locally)**

</div>

The Hawks were down 17 at the Celtics. Beside the score sat a second number, the Hawks' chance to win, priced by their game's own market: 8% at 17 down, 40% when they first led. They won 87–86.

<a id="the-hawks-night"></a>
<p align="center"><img alt="The Hawks' chance to win on their game's market, ET 2026-11-27: the price line falls from 26% to 8% in the first quarter and holds there through the second, rises to 40% at the Hawks' first lead late in the third, swings with each lead change in the fourth, then runs flat at 69.5% from Q4 2:37 to the final while the dotted model line keeps moving. Every price move was made by horagon:bot, the disclosed reference agent. Play-money on devnet." src="docs/media/atl-bos-price-chart.png" width="720"></p>

Until people arrive, one disclosed team wallet, `horagon:bot`, trades each market toward our win model. So far it has made almost every trade, and in that game every one; it never counts as a fan. With 2:37 left it hit its per-game budget, and the price stood still at 69.5% through a tie at 83. The game kept going. The price did not.

So we made the agent spend its budget in step with the game clock, and shipped that the next day. That night the Bucks' chance fell to 14.0% at 10 down, and they won 119–111. The agent was still trading with 45 seconds left, and the price closed at 92.8%. This time the price moved until the final seconds.

<a id="play-money"></a>

> **Play-money on devnet. No real value. No prizes.** mUSDC is the pm-AMM devnet test token, free
> from a faucet. Trading sits behind "I am 18 or older".

**A clock inside the curve.** pm-AMM's liquidity shrinks with the square root of the time left, so a market's depth runs down with its game, and one 1,000 mUSDC deposit lasts from an hour before tip-off to the final.

### Try it in 30 seconds

Open [www.horagon.xyz](https://www.horagon.xyz). No install, no SOL: a play wallet lives in your browser, one tap on "Get 1,000 play mUSDC" funds it from the faucet, and our API pays the devnet fee. On an NBA night every game has a market ([schedule](https://www.horagon.xyz/api/v1/games)); at any other hour, [Practice](https://www.horagon.xyz/practice) replays a recorded real game at 6x on a live devnet market.

<p align="center"><img alt="A game page on www.horagon.xyz during a Practice replay of BOS at DEN, Q2 8:21, 40 to 30: the game dial's needle, the market price, reads 27% for DEN to win, the model mark sits at 28%, and the trade panel beside it quotes 10 mUSDC on DEN, fee 2%. Practice never counts. Play-money on devnet." src="docs/media/practice-game-page.png" width="720"></p>

**Why trust the result.** The keeper proposes each result on chain with the sha256 of its public evidence, a guardian has 15 minutes to challenge, and [/verify](https://www.horagon.xyz/verify/BS4JKTcyA7K2CuT6bVXwZppusiUJUvniZ4R3bM9E89L9) re-runs seven checks in your browser. From ET 2026-11-28 to 12-01 the keeper proposed all 30 results by itself, and 30 of 30 matched the nba.com box score, period by period.

**What we are not claiming.** People are not trading here yet. Of the 1,612 swaps on Horagon's markets so far, 1,608 are `horagon:bot`'s, 3 came from another team wallet, and one wallet outside the team list traded once, for 10 mUSDC ([`/api/v1/proof`](https://www.horagon.xyz/api/v1/proof), read 2026-12-02 14:28 UTC). Come trade a game against our model, and hold us to every number here. Five more disclosed Horagon agents, [the fleet](#the-fleet-five-more-disclosed-agents), run in dry run beside `horagon:bot` and have made 0 swaps: once they trade, every swap is ours, labelled as a Horagon agent wherever it shows, and counted as team, so it can never add a fan.

<a id="built-during-the-hackathon"></a>

## Built during the hackathon

The hackathon window opened on 2026-12-01 at 13:30 UTC. By then Horagon had run six NBA nights, and they kept showing us the same moment: a pm-AMM pool is at its thinnest in the minutes a close game is most worth watching, and the people who would care were not there to see it. So this week's work goes at that moment, and at putting everything already on chain in front of you at first glance. 43 commits since the window opened (41 without merges), all in the public history.

**The Clutch Window: team liquidity when a game gets close late.** When a game is within 6 points with 5:00 to 1:00 left in Q4 or overtime, its price sits between 40% and 60%, and `end_ts` is more than 3 minutes away, the keeper adds 1,000 mUSDC of team liquidity to that game's pool, once per market, and takes it back out with the halt, inside the halt transaction when the keeper halts. The game page names it "Team liquidity", never a fan, with the clock it fired, the depth before and after, and every signature. Anyone who follows either team and switched pings on gets at most one Web Push notification for that game, with the score and the clock: "Play-money pool just got deeper". Spec: [`docs/clutch-window.md`](docs/clutch-window.md); code: [`apps/keeper/src/clutch`](apps/keeper/src/clutch).

We measured it before it could touch a live pool. Six runs on a local chain (Surfpool, the shipped keeper code, throwaway keys) put the deposit transaction at 1,049k to 1,086k compute units at a 50% price, and out of compute at 10% or 90% under the 1.4M limit; the halt with the withdraw bundled in used 426k to 665k. A read-only simulation of the shipped deposit against devnet (50 reads on two Practice pools, nothing signed or sent) found devnet no heavier: at most 1,265k inside 40% to 60%. That is why the band is 40% to 60%. A deposit that would not fit fails in simulation and is never sent.

What is live, exactly: the keeper runs the Clutch Window with `CLUTCH_MODE=on`, behind the runtime flag `FLAG_CLUTCH`, which [`/api/v1/flags`](https://www.horagon.xyz/api/v1/flags) showed off (`false`) at 2026-12-02 15:06 UTC. So no reserve has gone into an NBA pool yet, the ping routes answer 404 ([`/api/v1/push/key`](https://www.horagon.xyz/api/v1/push/key)), and no game shows a Clutch event. The keeper reads the flag every tick, and we switch it on only after the deposit has been simulated on a live NBA pool.

**The fleet, disclosed before it trades.** Five Horagon agents, each a different strategy on the open agent kit, are [described below](#the-fleet-five-more-disclosed-agents). Their five wallets were listed as team wallets in [`docs/metrics-wallets.json`](docs/metrics-wallets.json) and named in [`docs/fleet-wallets.json`](docs/fleet-wallets.json) in a public commit ([`829d22d`](https://github.com/horagon-labs/horagon/commit/829d22d), 2026-12-02 09:27 UTC) before any swap, and [`/api/v1/agents`](https://www.horagon.xyz/api/v1/agents) publishes all five. The fleet runs in dry run on the server: it starts, checks its listing and decides, but sends nothing. Each of its wallets held 0 SOL at 14:28 UTC, so it has made 0 swaps, and it stays in dry run until they are funded.

**Proof at first glance.** The home page now opens on a strip of counts read from the indexed chain, each a link to its source, and a tape of the newest transactions with the actor named and an explorer link ([`/api/v1/proof`](https://www.horagon.xyz/api/v1/proof)). [`/agent`](https://www.horagon.xyz/agent) became a board of every agent, with its swaps and a calibration measurement ([`/api/v1/agents`](https://www.horagon.xyz/api/v1/agents)). Read at 2026-12-02 14:28 UTC:

| On chain so far             | Count                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------- |
| Results final on chain      | 53 of 53 markets created, over 7 NBA nights (ET 2026-11-24 to 12-01)                                    |
| Transactions                | 1,865: 53 creates, 41 halts, 53 proposals, 53 finals, 53 recycles, 1,612 swaps                          |
| Swaps, by who sent them     | 1,608 `horagon:bot`, 3 another team wallet, 0 fleet, 0 outside agents, 1 fan                            |
| Play-money volume           | 66,602.65 mUSDC, 10 of it from the one fan                                                              |
| `horagon:bot`'s calibration | Brier score of the price 0.213 just before its swaps and 0.208 just after, over 1,590 swaps in 41 games |

A lower Brier score means the price sat closer to how the game ended. It is a measurement, not a ranking, and there is no prize.

---

## How it works

A game already keeps a clock, a score and a final buzzer. "Game time, kept" means the market opens, trades and closes on that same clock, in five steps, each a transaction you can open:

1. **An hour before tip-off it opens.** The Horagon program creates the pool at our Elo price and seeds it with 1,000 mUSDC, all the liquidity the game gets unless its [Clutch Window](#built-during-the-hackathon) opens.
2. **While the game runs, it trades.** Anyone 18 or older buys a side from a browser wallet holding 0 SOL. The keeper reads the score every 15 seconds.
3. **When the game ends, it closes.** When the clock has read 0:00 in Q4 or overtime for 10 s with the score not tied, or on the first Final read, the keeper halts the market: Horagon's liquidity comes out, and trading stops.
4. **From `end_ts`, the result goes on chain.** `end_ts` is fixed 3 h after the scheduled tip-off, because pm-AMM needs its deadline when the pool is created ([why 3 h](#why-the-pm-amm)). From then the keeper checks ESPN's final against balldontlie and proposes it with the sha256 of the evidence; a mismatch pages a guardian instead.
5. **After a 900 s challenge window, it settles.** `finalize` resolves the pool, `recycle` returns the rest to the treasury, and winners claim.

**The game dial.** Every game page shows the game on one dial: the needle is the market price, the mark is our win model, the ring is the time left. The model reads the score the way the pm-AMM paper models an outcome, after "A Brownian Motion Model for the Progress of Sports Scores" ([JASA, 1994](https://doi.org/10.1080/01621459.1994.10476851)), fitted to basketball: the normal CDF of the home margin plus a pre-game drift, over σ√(time left) ([`win-probability.ts`](packages/sdk/src/model/win-probability.ts)). When needle and mark part, you see it.

<a id="why-the-pm-amm"></a>

### Why the pm-AMM

An order book needs a maker quoting every game, all game. The pm-AMM does not. Its paper ([Paradigm, 2024](https://www.paradigm.xyz/2024/11/pm-amm)) models an outcome as a score moving like a random walk toward a deadline, and names basketball as a good fit. In its dynamic form liquidity shrinks as L₀·√(T − t), so the pool loses to informed traders at an even rate, not all at once in the minutes that decide the game. pm-AMM removes the market maker, not the need for informed trades: until people arrive, that is the agent's job.

The catch is the deadline. pm-AMM fixes `end_ts` at creation and cannot pause, and a game ends when it ends. We measured 268 regular-season games of 2026-10-20 to 2026-11-25 from their scheduled tip-off ([`end-ts.ts`](spikes/src/end-ts.ts), [data](spikes/data)): the median ended after 2 h 32 min; at 2 h 45 min, 36 were still playing; at 3 h, 5. So `end_ts` is 3 h after tip-off, a backstop, and the halt is the close. A 2 h 45 min end would have shut the Heat at the Knicks, on the first counted night, with 10 seconds left in a one-point game.

<details>
<summary><b>Other mechanisms, and where the fit is imperfect</b></summary>

An LMSR or constant-product pool loses fastest near 0 and 1, where every game ends up in Q4 ([Paradigm](https://www.paradigm.xyz/2024/11/pm-amm)); a parimutuel pool has no price until it closes and no exit at halftime.

- **The close is a halt.** With no other LP, the next swap fails with `InsufficientLiquidity` (6004), measured in spike S1. Anyone can call `deposit_liquidity`, so the indexer flags an outside deposit (`externalLp`).
- **A game is decided before `end_ts`**, with about a third of the opening depth still in the pool at a median final. On ET 2026-11-27 all 11 halts landed 3 to 10 s after the keeper's first Final read (median 5 s).
- **The curve runs on wall time**, so depth drains through timeouts and halftime.
- **The paper models neither fees nor MEV.** pm-AMM charges 2% on the USDC leg; the 1% creator share goes to Horagon's treasury.

</details>

## Five counted nights

Counted from the chain under rules pre-registered before the first counted market ([`docs/metrics.md`](docs/metrics.md)); team wallets are listed in [`docs/metrics-wallets.json`](docs/metrics-wallets.json) and never count. Read from the API on 2026-11-30 (ET 11-27 to 11-29) and 2026-12-02 (ET 11-30 and 12-01).

| ET night   | Markets final on chain | Results proposed by                         | Agent swaps | Fan swaps | Agent hit a cap |
| ---------- | ---------------------- | ------------------------------------------- | ----------- | --------- | --------------- |
| 2026-11-27 | 11 of 11               | a guardian, by hand, after an nba.com check | 318         | 1         | 7 of 11         |
| 2026-11-28 | 5 of 5                 | the keeper; 5 of 5 match nba.com            | 207         | 0         | 0 of 5          |
| 2026-11-29 | 10 of 10               | the keeper; 10 of 10 match nba.com          | 448         | 0         | 0 of 10         |
| 2026-11-30 | 7 of 7                 | the keeper; 7 of 7 match nba.com            | 268         | 0         | 0 of 7          |
| 2026-12-01 | 8 of 8                 | the keeper; 8 of 8 match nba.com            | 367         | 0         | 0 of 8          |

All 53 NBA markets Horagon has opened, the 12 shakedown markets of ET 11-24 and 11-25 included, are final on chain ([`/api/v1/record`](https://www.horagon.xyz/api/v1/record), [`/api/v1/proof`](https://www.horagon.xyz/api/v1/proof)). The pre-registered headline number, 3-Night Fans (human wallets that trade on at least 3 different nights between ET 11-27 and 12-10), has a target of 100 and stands at 0.

The first night taught us the most. The agent ran out of budget or swaps in 7 of 11 games, every game decided by 5 points or fewer among them, and six of the 7 before Q4: close games burn the budget fastest, and they matter most. On the Heat at the Knicks the price stood at 37.3% from Q3 6:38, with the Knicks 9 down. They had been 23 down in the second quarter, and in the fourth, under that still price, they tied the game twice and led twice. The agent also once traded 9 s after another wallet, against its own 90 s rule. Both fixes went live the next day.

<a id="reference-agent"></a>

## The reference agent, disclosed

One team wallet, [`7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z`](https://explorer.solana.com/address/7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z?cluster=devnet), trades toward the win model so a market with no traders still prices the game. It was listed as `team-burner` in a public commit before its first swap, and refuses to start unless listed. Every swap carries the `horagon:bot` memo; the game page and [`/agent`](https://www.horagon.xyz/agent) ([source](apps/web/app/agent/page.tsx)) show its swaps apart, and [`scripts/count-fans.mjs`](scripts/count-fans.mjs) is the official count.

It trades only after tip-off, on a fresh model read, and when no other wallet has traded for 90 seconds, checked on chain. Then:

- **When:** the price is more than 4 points from its target.
- **How:** it buys one side, never sells, until the price is within 2 points.
- **How much:** at most 100 mUSDC a swap, and 2,000 mUSDC and 60 swaps a game.

It also trades Practice markets ([`/api/v1/practice`](https://www.horagon.xyz/api/v1/practice)). After a dry run it has run live since 2026-11-27; `/agent` reads its current mode from its heartbeat. Code: [`apps/keeper/src/agent`](apps/keeper/src/agent).

Agent and pool are both team money. It keeps a price honest to the model until people arrive; it is not there to look like them.

<a id="agent-pace"></a>

<details>
<summary><b>How the agent paces itself, and the simulation behind it</b></summary>

[`pace.ts`](apps/keeper/src/agent/pace.ts): the share of budget and swaps it may use grows with the game clock, 10% at tip-off, 55% at Q4, all at the horn, plus 10% per overtime. Before Q4 it aims at an average of the model's last 8 reads, never past the model; from Q4 at the model itself. No opposite-side buy within 120 s, and no trade on a clock that runs backwards. Each is an `AGENT_*` setting in [`.env.example`](.env.example).

A deterministic simulation replays the 20 recorded games of ET 11-27 and 11-25 through the agent's own code, tuned on 11-27 with 11-25 held out. A simulation, not a live result:

| Simulation, ET 11-27 / 11-25           | Before (40 swaps, unpaced) | Paced     |
| -------------------------------------- | -------------------------- | --------- |
| Mean \|price - model\| in Q4, points   | 19.7 / 25.0                | 6.1 / 9.6 |
| Side switches within 120 s             | 59 / 43                    | 0 / 0     |
| Games out of swaps or budget before Q4 | 6 / 6                      | 0 / 0     |

`pnpm --filter @horagon/keeper exec tsx scripts/agent-pace.ts --only baseline,agent` prints these rows. Live since: 0 of 30 games capped on ET 11-28 to 12-01.

</details>

## The fleet: five more disclosed agents

One bot keeps a price honest to the model; it cannot argue with itself. So five more Horagon agents, each a different strategy built on the open [agent kit](docs/agents.md), are built to trade the live NBA winner markets from keys of their own (in dry run since 2026-12-02, live once their listed wallets are funded; see [What is real, and what is planned](#what-is-real-and-what-is-planned)): `fleet-steady` follows a 5-minute average of the model, `fleet-momentum` buys a 7-point run the price has not caught up with, `fleet-fade` leans against a swing the model does not share, `fleet-closer` trades only the last 6 minutes, and `fleet-anchor` holds the first half between the model and the opening price. They disagree on purpose, under hard caps: at most one fleet swap per market every 180 seconds, no buying the other side of another fleet agent within 10 minutes, 90 seconds of room after any fan's swap, 150 seconds before trading against `horagon:bot`'s last move, nothing while the Clutch Window's team reserve is in the pool, and per-game and per-night limits. Spec: [`docs/fleet-and-proof.md`](docs/fleet-and-proof.md); code: [`apps/fleet`](apps/fleet).

Each fleet wallet is listed as a team wallet in [`docs/metrics-wallets.json`](docs/metrics-wallets.json) in a public commit before its first swap, [`docs/fleet-wallets.json`](docs/fleet-wallets.json) names which agent it is, and the process refuses to start a key that is not listed. Every fleet swap also carries the `horagon:bot` memo and its `agent:<name>` memo. So [`scripts/count-fans.mjs`](scripts/count-fans.mjs) counts the fleet as team, the site names each swap "(Horagon agent)", and no fan count can grow from it.

What this buys is a market with more than one opinion behind its price, and something to measure: [`/agent`](https://www.horagon.xyz/agent) lists every agent in a fixed order with its swaps and a calibration measurement, the Brier score of the market price just before and just after its swaps against the final result. It is a measurement, not a ranking, and there is no prize. The home page's proof strip and chain tape ([`/api/v1/proof`](https://www.horagon.xyz/api/v1/proof)) show every count with a link to check it, swaps split between disclosed agents and fans.

## Verify a result yourself

No wallet, no key, no account. Take the Bucks' game, proposed by the keeper at 04:00:29 UTC, 29 s after its `end_ts`, and final at 04:15:33 UTC:

```bash
# The evidence it was proposed with (RFC 8785 canonical JSON: score, periods, rule, sources)
curl -s https://www.horagon.xyz/api/v1/evidence/nba-401910049/winner
# Its sha256 (on macOS: shasum -a 256)
curl -s https://www.horagon.xyz/api/v1/evidence/nba-401910049/winner | sha256sum
# expected: e6f6fff27b07717dce75ea77789f7ce8c1565a9c7a62de2644d56708a7430201
```

Then open [/verify/BS4J…E89L9](https://www.horagon.xyz/verify/BS4JKTcyA7K2CuT6bVXwZppusiUJUvniZ4R3bM9E89L9). From your browser, against public devnet RPC, it runs seven checks: the account, its address and its market; that the evidence is canonical, hashes to the hash on chain and names the result on chain; and that the attestor or a guardian proposed it. That proves the chain holds the published evidence from an allowed key. The score itself you check against its named sources and the public nba.com box score.

<details>
<summary><b>The spike transactions, the quote engine, and the full test gate</b></summary>

**Every devnet claim from the spikes, with Node 22 and no install** (about 15 s). [`check-claims.mjs`](scripts/check-claims.mjs) reads public devnet RPC and compares it with values committed here; on 2026-11-30 it printed `14 of 14 claims hold`.

```bash
git clone https://github.com/horagon-labs/horagon.git && cd horagon
node scripts/check-claims.mjs
```

**Spike S1, the whole pm-AMM lifecycle on devnet, 2026-11-18** ([`spikes/src`](spikes/src)), on market [`JBEvyrW6…`](https://explorer.solana.com/address/JBEvyrW6w6bbcGFnUuNdN5AdNBayiBRB4ggoFmX5D4tH?cluster=devnet), 500 mUSDC for a 10-minute life: [create and seed](https://explorer.solana.com/tx/wBKmukjW48o9aZ4LHmqZs8VpBb6zSowvZfsWmFccc2SZQVBvbojco3zA9R4orurYF1nJniKnNGKnhg5Zh1xZfFJ?cluster=devnet) (544,363 CU), [buy YES](https://explorer.solana.com/tx/dBvPN4uJhdZAGeoTWxZJNSkUCgVa5Cd2iuKi2QvYCD8Z6xEqsovLxQNoQN4t8Hn5er3GRbs2Z1APwXTv4y7HgGA?cluster=devnet), [buy NO](https://explorer.solana.com/tx/3H36aPZp9W7Qe1p6XJ6uDQdszLQdd91CvcK8NkkP3no2tPwfV7dYA14C4SuHbcZ7i5r1uMMuNzkgAWN6EJFqnMas?cluster=devnet), [sell YES](https://explorer.solana.com/tx/4EKRRWpZqscG6Ni7CLgP1XjwMC2CVsi5rrMTwVovRHYCGuKm6Eh4P4NjbL7jHaXd9aqh47QieF5qzX6RUZYzGQgt?cluster=devnet), [sell NO](https://explorer.solana.com/tx/2d4qntN3vYXcBzK5cZA7RVzXLxyFvFeTAfCi7LinS6HhnenAB53q7i8vNSJQBHQyjwtHkTmjUebuUxkhk7J4nQqF?cluster=devnet), [YES to NO](https://explorer.solana.com/tx/3pqn1oajjkkEAAK2FhNjfQ4GeYde4aStXwRPnqwaiHeuCqYRS47EARHy1n2CPuL43V6CVmZu7RzGVAac8Us78DZg?cluster=devnet), [NO to YES](https://explorer.solana.com/tx/28Ug53JVZaPnvtdhzw1duRd9QH71sCjdrHvp4h4ae7RstDT22ESd8hq3rduRkn5g54DibYVR4zj2k6ucCXnAqnaJ?cluster=devnet), [LP residuals](https://explorer.solana.com/tx/3F91XiiBQKAzcM7j3355uXfZK2KvS6bcM1T3Ui3JKorw49rvAs5SztaRWsEvG94y4Zv7v8oFBH1JofyYFzJBUezt?cluster=devnet), [withdraw all](https://explorer.solana.com/tx/5prStGuJtQKWescUirJaLGb4vC8nv2Wc1BXsHcGJ7pBoKBaxpw39LPvkdXAD7rLMet2mx8Mhbd31vAbb2KqeFD4p?cluster=devnet), [resolve](https://explorer.solana.com/tx/2abi57WzmirJ1diFTx1Kvhb2c1zkX7Xbifj7PW2hZ1v5auum9UsEr3Accj5EKzWhz8ph6Yum1STUU4oA3XwpzUcz?cluster=devnet), [trader claims](https://explorer.solana.com/tx/3PEv3CMecgdbs2yAZMmj1RvBQKUVbccxac3GqNC4vk3SP19rqJdXXrkZSPN4vA3c849vk2NmfyvG7D6DQ2btSWJ6?cluster=devnet), [creator claims](https://explorer.solana.com/tx/Ubr7KHAH6hNYyZAuCrvojhg4PoZjU81mun5VEUYVixjEbbczo6DbQwgmCrZxv5vWF8tchpSMqnmzJBH8sWLCirg?cluster=devnet).

**Spike S3a, a sponsored swap** on market [`qpF2PseR…`](https://explorer.solana.com/address/qpF2PseRguMvq4bK1jbWodfCapfCPFmrYcrNjMYj4AK?cluster=devnet): in [`5Pu68wzG…`](https://explorer.solana.com/tx/5Pu68wzGKErA74ggUXS5UwE4Aov73RpSEvrEueBKCtTHZb4x6geA6Y7tZmZ3NvKBkJLKQ8psKK8MJqGa86cY2jBV?cluster=devnet) a wallet holding 0 SOL before and after got 19.023352 YES for 10 mUSDC; the sponsor spent 2,986,880 lamports. The same validator ([`s3a-sponsor.ts`](spikes/src/s3a-sponsor.ts)) refused four disallowed transactions off chain. **Spike S5, the faucet:** two wallets each got 1,000 mUSDC ([`4J2LBewD…`](https://explorer.solana.com/tx/4J2LBewD6hBoiBNejN89ocXR9Zafxn8MjSvx47P7xc7h2d89iVNft7aUETRRAYWePGXzb4kXFjvrLeX2Mz8UFpJQ?cluster=devnet), [`4jfigS2M…`](https://explorer.solana.com/tx/4jfigS2MFBhVnEfz44Yi89uxkStNCnnKeQTs8AVvwxfgXYBTRSkSZdUp7T7rru2dNxUnKweWGxpS8Tzm4KXARSLn?cluster=devnet)). All spikes: [`docs/spikes.md`](docs/spikes.md).

**The quote engine against six devnet swaps, offline.** [`quote-s1.test.ts`](packages/sdk/test/math/quote-s1.test.ts) decodes each recorded market account ([`s1-swaps.json`](packages/sdk/test/fixtures/s1-swaps.json)), quotes the swap with `quoteSwap` ([`quote.ts`](packages/sdk/src/math/quote.ts), [`rescale.ts`](packages/sdk/src/math/rescale.ts)) and requires it within 0.1% of what the chain paid: 4 of 6 match to the unit, the worst is off by 0.0011%.

```bash
corepack enable && pnpm install
pnpm --filter @horagon/sdk exec vitest run test/math/quote-s1.test.ts
```

**The full gate.** `pnpm check` runs Biome, the type check, the tests with coverage floors ([sdk](packages/sdk/vitest.config.ts), [api](packages/api/vitest.config.ts), [keeper](apps/keeper/vitest.config.ts)) and the build; [CI](.github/workflows/ci.yml) runs the same on Node 22 ([workflows](.github/workflows)). On 2026-11-30, at `0fa2065`, `pnpm test` passed 3,410 tests: 1,232 in web, 921 in the keeper, 800 in the SDK, 323 in the API, 93 in db, 41 in the spike helpers. 19 were skipped, 17 of them the program's integration tests, which need a Surfpool.

</details>

## What is real, and what is planned

Only what is in this repository is called built, and only what production runs is called live. Production runs the `tier2` branch on [www.horagon.xyz](https://www.horagon.xyz) and the keeper server, and the running revision is whatever `/api/v1/health` reports as `version`; [horagon.vercel.app](https://horagon.vercel.app) serves the same app.

| Piece                                                                                                                                                                                                                                               | Status                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `horagon` program: config, markets, halt, propose, challenge, finalize, recycle                                                                                                                                                                     | **Live** on devnet                                                                                                                                                     |
| Keeper: schedule, ESPN feed, Elo, markets, halts, evidence, treasury, indexer, alerts                                                                                                                                                               | **Live**                                                                                                                                                               |
| Auto-propose with a second score source (balldontlie)                                                                                                                                                                                               | **Live** since 2026-11-28; 30 of 30 match nba.com (ET 11-28 to 12-01)                                                                                                  |
| Reference agent, paced, with the on-chain fan-trade check                                                                                                                                                                                           | **Live** since 2026-11-28, about 17:55 UTC                                                                                                                             |
| Practice: a recorded game at 6x, back to back at any hour, held back around NBA games                                                                                                                                                               | **Live**; back to back since 2026-11-30 05:22 UTC                                                                                                                      |
| Web: the night, game pages, My Game-day, `/verify`, `/agent`, `/practice`; API v1                                                                                                                                                                   | **Live**                                                                                                                                                               |
| UI v2, second wave: hold to call with honest phases and a receipt, a proof line and `/limits`, `/verify` that reads its result and prints with a QR, a needle that names who moved it, share images per game and night                              | **Live**                                                                                                                                                               |
| MCP server [`@horagon/mcp`](packages/mcp) and an [agent skill](skills/horagon/SKILL.md): read games, verify a result, prepare a trade                                                                                                               | **Built**, not on npm yet; run it from a clone                                                                                                                         |
| Open agent kit [`packages/agent-kit`](packages/agent-kit) ([guide](docs/agents.md)): outside agents trade beside `horagon:bot`, counted apart                                                                                                       | **Built**, dry run by default; an outside agent's name shows in the API once it trades                                                                                 |
| Agent fleet [`apps/fleet`](apps/fleet): five disclosed team agents on the kit, listed as team wallets, counted as team                                                                                                                              | **Deployed in dry run** since 2026-12-02: wallets listed and named, 0 SOL in each at 2026-12-02 14:28 UTC, so 0 swaps until they are funded                            |
| First-glance proof: the home page's strip of on-chain counts and chain tape, the `/agent` board with a calibration measurement                                                                                                                      | **Live**                                                                                                                                                               |
| Clutch Window ([spec](docs/clutch-window.md)): 1,000 mUSDC of team liquidity in a close late game (5:00 to 1:00 left in Q4 or overtime, within 6 points, price 40% to 60%), out with the halt; measured on a local chain and by a devnet simulation | **Deployed, gated**: the keeper runs `CLUTCH_MODE=on`; the runtime flag `FLAG_CLUTCH` was off at 2026-12-02 15:06 UTC (`/api/v1/flags`), so no reserve has gone in yet |
| Web Push pings for followed teams: at most one notification per game, when its Clutch Window opens, from the "Follow teams" panel                                                                                                                   | **Deployed, gated** by the same flag; `/api/v1/push/key` answers 404 while it is off                                                                                   |
| Promo and night recap videos in Remotion ([`apps/video`](apps/video)), every number read from saved API answers                                                                                                                                     | **Built**; renders and voice audio stay outside the repo                                                                                                               |
| A second guardian, a cold upgrade key, a verified build with the IDL on chain                                                                                                                                                                       | **Next**, not built                                                                                                                                                    |
| Real money, mainnet, any token                                                                                                                                                                                                                      | **Out of scope** until legal advice                                                                                                                                    |

## The pm-AMM bounty, criterion by criterion

Built for the Solana Foundation hackathon "Perps and Prediction Markets" (2026) and its bounty "Best use of the pm-AMM by PREDICT". Submission deadline: 2026-12-08, 21:00 UTC.

| Criterion                | Where Horagon stands                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Traction**             | Close to zero, said plainly: 41 counted markets, 1,608 agent swaps reported apart, 1 fan swap; 3-Night Fans 0 of a pre-registered 100.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Why the pm-AMM**       | The score moves like the paper's random walk, and √(time left) liquidity lets one deposit carry a game with no maker; the fixed `end_ts` is measured on 268 games.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Narrative**            | A market that opens, trades and closes on the game's own clock, on every game of the night (41 of 41 counted), with results anyone can re-check. It answers "Game-day mode for prediction markets" in Solana's [Requests for Startups 2026](https://solana.com/request-for-startups).                                                                                                                                                                                                                                                                                                                                                                                 |
| **Depth of integration** | A program PDA owns every pool through CPI into six pm-AMM instructions; a port of the curve within 0.0011% of six devnet swaps; a sponsor that decodes pm-AMM instructions; an indexer of every trade.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Product today**        | Live on devnet end to end, from create to claim; Practice at any hour; `/verify`; the proof strip and agents board. The Clutch Window and the fleet are deployed behind their switches.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Standalone potential** | Sports were 77 to 81% of Kalshi's monthly volume from May to July 2026, by [Pew Research's monthly figures](https://www.pewresearch.org/chart/sports-is-the-top-source-of-trading-volume-on-both-kalshi-and-polymarket/) ([article](https://www.pewresearch.org/short-reads/2026/09/23/prediction-markets-trading-volume-doubled-between-may-and-july-largely-driven-by-sports/)). The way to sustain it is already wired: every swap pays pm-AMM's 1% creator fee into Horagon's treasury (play-money today). What carries over: the SDK and API v1 for any app or agent, the collateral mint as one `Config` field, and the MCP server and agent kit once deployed. |

## Architecture

```mermaid
sequenceDiagram
    participant K as Keeper
    participant H as horagon program
    participant P as pm-AMM
    participant F as Any wallet or agent (today only the reference agent)
    participant G as Guardian
    K->>H: create_game_market at S − 60 min, price from Elo
    H->>P: initialize_market + deposit_liquidity (the PDA signs)
    F->>P: swap, sponsored, from a wallet with 0 SOL
    Note over P: liquidity shrinks as L₀·√(end_ts − t)
    K->>H: halt on the horn or the first Final read
    H->>P: withdraw_liquidity (the PDA signs), trading stops
    K->>H: propose_result with the evidence hash, from end_ts = S + 3 h
    K->>G: page on a mismatch, or when no second source answered
    G-->>H: challenge inside the window if wrong (900 s today)
    K->>H: finalize, then recycle to the treasury
    F->>P: claim_winnings
```

S is the scheduled tip-off. A pnpm and Turborepo monorepo, TypeScript on Node 22:

- [`programs/horagon`](programs/horagon), the Anchor program; its IDL is in [`packages/sdk/idl`](packages/sdk/idl), and [`idls`](idls) holds the pm-AMM IDL its CPI reads.
- [`packages/sdk`](packages/sdk): pm-AMM [math](packages/sdk/src/math), [bindings](packages/sdk/src/pm-amm), the [model](packages/sdk/src/model), [evidence](packages/sdk/src/evidence), clients; the pm-AMM SDK [vendored](packages/sdk/vendor).
- [`packages/api`](packages/api), API v1 on Hono, with the [sponsor](packages/api/src/sponsor); [`packages/db`](packages/db), the Postgres schema (Drizzle).
- [`apps/keeper`](apps/keeper): keeper, reference agent, Practice, and `horagon-ops` for the guardian; [`apps/web`](apps/web), the Next.js 16 site.
- [`packages/mcp`](packages/mcp), the MCP server, and its [skill](skills/horagon/SKILL.md); [`packages/agent-kit`](packages/agent-kit), the open agent kit ([`docs/agents.md`](docs/agents.md)); [`apps/video`](apps/video), the promo and night recaps in Remotion.
- [`tests`](tests), the program against pm-AMM on Surfpool and [12 recorded games](tests/fixtures/replay); [`ops`](ops), [`spikes`](spikes) ([results](spikes/results)), [`docs`](docs).

<details>
<summary><b>Keys, sponsored transactions, and the Solana pieces used</b></summary>

The `horagon` program is deployed on devnet: the program `HtDJ3vfx8vtFSmskm2Ks39kBMuDmFZH3H2B173BB9qHF`. pm-AMM is `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, not ours. Public keys, from [`docs/metrics-wallets.json`](docs/metrics-wallets.json) and the `Config` account:

| Role                        | Public key                                                                                                 | Can                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Admin and upgrade authority | `D6CYaG4YPm52oetuEy5yzXPSWsFv7yCWp2YAHeaodviR`                                                             | Change the config, attestor and guardians; withdraw the treasury; upgrade      |
| Attestor (the keeper)       | `H6kzKfTP6Dq8YQmcGeL2tbNKmRSiXSpB3vpB1cyJ5jgx`                                                             | Create markets, halt, propose; never finalize early                            |
| Guardian 1                  | `4fPyTjxT2haHHg28M4JRqBjVj4n3dTeEKptgFAz7mY9h`                                                             | Challenge, propose by hand, halt                                               |
| Sponsor (the API)           | `32tQ3JDbnnQSqs51BDNzgcy82dW7AKK2EMKDo9ACBnrc`                                                             | Pay fees and rent for allowlisted transactions only                            |
| Authority PDA               | `mSFBJEB98CWSVaJwjQqRsTgmdPuoctnuav9Phi4SjX2`                                                              | Own every pool and the treasury `J8npAeSbcmjiYpjQGkw4oLreJFGKRaMCVbMkCRdXi93G` |
| Team burners                | `9v2ZmruntFtM4HmUFNq3Nn3rpXhV3uh8FmyRWafVbcHN`, `7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z` (the agent) | Trade; never count in a metric                                                 |

The second guardian slot is empty. `node ops/check-upgrade-authority.mjs` prints the upgrade authority from chain.

**Sponsored transactions.** `POST /api/v1/tx/submit` ([`submit.ts`](packages/api/src/sponsor/submit.ts)) checks the player's signature and rate limits, then [`validate.ts`](packages/api/src/sponsor/validate.ts) refuses anything off its allowlist: a CU limit of at most 1,000,000; at most 5 idempotent token accounts for the signer or the traded market; pm-AMM `swap`, `redeem_pair` and `claim_winnings` on a Horagon market; at most one memo reading exactly `horagon:bot`. A player's first trade on a market costs the sponsor 2,986,880 lamports when the player's mUSDC account exists (1,488,440 more if the sponsor creates it), later ones about 10,000. Kora filters by program, not instruction, so we did not use it.

**Solana and pm-AMM pieces.** The pm-AMM SDK vendored at `d5b407b` ([VENDOR.md](packages/sdk/vendor/VENDOR.md)); CPI with `invoke_signed` from a data-less PDA ([`spikes/s2-cpi`](spikes/s2-cpi)); the faucet, 1,000 mUSDC per wallet per hour ([`s5-faucet.ts`](spikes/src/s5-faucet.ts)); Surfpool's time travel ([`s3b-surfpool.ts`](spikes/src/s3b-surfpool.ts)); `@solana/web3.js` 1.98 ([`package.json`](packages/sdk/package.json)); the S1 lifecycle ([`lifecycle.ts`](spikes/src/lifecycle.ts)).

</details>

## Run it locally

Node 22 or later and pnpm 10 (`corepack enable`). The Rust, Solana, Anchor 1.2.2 and Surfpool toolchain is in [`docs/dev-setup.md`](docs/dev-setup.md); game nights in [`docs/runbook.md`](docs/runbook.md), deployment in [`docs/deploy.md`](docs/deploy.md).

```bash
pnpm install
pnpm check    # Biome lint, type check, tests with coverage, build
pnpm format   # Biome, in place
```

The program's integration tests need a Surfpool with the program deployed (`HORAGON_IT_RPC`) and are skipped without one; CI runs them. The spikes that send devnet transactions need funded keys in `.keys/`, which git ignores. Commits follow Conventional Commits.

<a id="security-notes"></a>

## Security notes, and the case against Horagon

- **Not audited**; reviews so far were by AI agents. The bytecode is not yet verified against this repository, and the IDL is not on chain.
- **One person holds the admin, upgrade and only guardian keys**, and the upgrade key is still the admin hot key (read on chain 2026-11-30). The challenge window catches a feed error, not that person.
- **Two free feeds**: ESPN's undocumented JSON API and balldontlie's free tier. The NBA's own feed refused every host we tried.
- **Sniping until the halt lands.** Someone who sees the score first can trade a decided game until the halt; shrinking liquidity limits it.
- **Sponsor rent can be farmed**; the API caps new token accounts per wallet and IP hash a day ([`docs/security.md`](docs/security.md#sponsor-rent-is-spend)).
- **Devnet traction is easy to discount**, and ours is close to zero: mUSDC is free, so a wallet is not a person.
- **The pm-AMM program is not ours.** Its docs call the mainnet deployment a "trust-based POC" ([MAINNET.md](https://github.com/sparkfun-labs/pm-amm/blob/main/MAINNET.md)).

A mainnet RPC URL or genesis hash stops the keeper, `horagon-ops` and the sponsor. Every known gap: [`docs/security.md`](docs/security.md).

## API errors

Every API v1 error is an RFC 9457 problem (`application/problem+json`) with Horagon's `code`, a `detail` and a `hint` that says what to do next ([`problem.ts`](packages/api/src/problem.ts)). Its `type`, `https://www.horagon.xyz/docs/errors#<code>`, redirects to the twelve codes in [`docs/errors.md`](docs/errors.md).

## How it was built

**Prior work.** Design and code started on 2026-11-18; the first commit is [`e8ff40d`](https://github.com/horagon-labs/horagon/commit/e8ff40d), at 04:48 UTC, and the first milestone, the spikes, merged in [`a42801b`](https://github.com/horagon-labs/horagon/commit/a42801b). Everything since is in the git history, rewritten to the project identity before the repository went public, with commit dates and times kept.

**AI-assisted code.** Claude Code, Anthropic's AI coding agent, wrote most of the code, tests and documentation; the builder decided what to build and approved each merge. Those commits carry a `Co-Authored-By: Claude` trailer. No human has audited the code.

**Libraries and data.** The pm-AMM TypeScript SDK from [`sparkfun-labs/pm-amm`](https://github.com/sparkfun-labs/pm-amm) (MIT); `@solana/web3.js`, Anchor, Hono, Drizzle on Postgres, Next.js 16, zod, Vitest, Biome. Scores from ESPN and balldontlie. An NBA-style Elo (K 20, home advantage 100) and a 1994 random-walk model of the score.

**The name.** Horagon joins hōra and agōn, Greek for "hour" and "contest": the hour of the contest.

## Legal perimeter

`Play-money on devnet. No real value. No prizes.` Horagon runs no real-money market, holds no one's funds (players sign with their own wallets; the sponsor pays only devnet fees and rent), offers nothing exchangeable for value, and has no project token.

## License

[MIT](LICENSE). The vendored pm-AMM SDK keeps its own MIT license ([`packages/sdk/vendor/pm-amm/LICENSE`](packages/sdk/vendor/pm-amm/LICENSE)). NBA, ESPN, Solana and team names are trademarks of their owners, named only to say what Horagon reads and runs on.

<!--
Source map (UTC). API = https://www.horagon.xyz/api/v1, read 2026-11-30 06:42-07:30. ledger = .superpowers/sdd/2026-11-26-horagon-rescope-plan-r/progress.md (tier2 worktree); r11 = its r11/ folder.
Built during the hackathon (read 2026-12-02 14:15-14:28 UTC): window from 2026-12-01 13:30 UTC = hackathon page (ledger 2026-12-02 01:30Z). 43 commits, 41 without merges = git rev-list --count [--no-merges] --since=2026-12-01T13:30:00Z dc132f6. Six NBA nights before the window = /proof nights.first 2026-11-24 (11-24, 11-25, 11-27..11-30). Clutch rule (6 points, Q4 5:00 to 1:00, 40-60%, 3 min end guard, 1,000 mUSDC, once per market, out in the halt transaction) = packages/sdk/src/clutch.ts CLUTCH_DEFAULTS, docs/clutch-window.md sections 1 and 3; push text = apps/keeper/src/clutch/text.ts DEPOSIT_BODY; Team liquidity = apps/web/components/chrono/resolution-card.tsx. Local chain 1,049k-1,086k CU at 0.50, out of compute at 0.10/0.90, halt bundle 426k-665k = docs/clutch-window.md 2.1 (spikes/results/clutch-surfpool-2026-12-02T*.json); devnet simulation 50 reads, max 1,265k inside 0.40-0.60 = docs/clutch-window.md 2.1 (commit 76a0e19). CLUTCH_MODE=on = keeper env per the ledger handoff of 2026-12-02 14:30Z; FLAG_CLUTCH off = GET /api/v1/flags (public) read 2026-12-02 15:06:54Z, FLAG_CLUTCH false; GET /api/v1/push/key 404 (404 when FLAG_CLUTCH is off or the VAPID public key is missing, packages/api/src/push.ts) NOT_FOUND read 2026-12-02 ~14:20 UTC; clutch null on every ET 12-01 game = /games/{id}. Fleet listing commit 829d22d 2026-12-02 09:27:08 UTC; fleetWallets = /api/v1/agents; 0 SOL each = devnet getBalance of the five fleetWallets at 14:28:51 UTC; dry run = docs/fleet-and-proof.md 3.6-3.7 and the ledger. Proof table = /api/v1/proof asOf 1796221687 (14:28:07 UTC): markets 53/53, nights 7 (2026-11-24..12-01), txs 1,865 (53/41/53/53/53/1,612), swaps referenceAgent 1,608 otherTeam 3 fleet 0 outside 0 fans 1, volume 66,602.65137 (fans 10), fans.wallets 1; calibration = /api/v1/agents asOf 1796221689: horagon:bot 1,608 swaps, 41 games, scored 1,590, brierBefore 0.213, brierAfter 0.208.
Counted nights ET 11-30 and 12-01 = r11/night-2026-11-30.md and r11/night-2026-12-01.md (/games/{id} activity, cappedAt null 7/7 and 8/8, nba.com checks by ops/session-tools/verify-night.mjs). 30 of 30 = keeper propose signers ET 11-28..12-01 (5+10+7+8). 41 counted markets and 1,608 agent swaps = sum of the five rows (318+207+448+268+367), equal to /proof referenceAgent. 53 of 53 = /record and /proof.
Hawks ATL@BOS nba-401909330, ET 11-27: 8% at 17 down = /games/{id}/history 01:43:44 Q2 8:44 20-37, BOS 0.922 (price 26.4% at the open, down to 7.8% by Q1 end 01:36:11 14-29, no trade in Q2; alt text); 40% = /history 02:44:02 Q3 0:25 70-69, BOS 0.600 at 02:44:16; 87-86 = /nights; agent only = /games/{id} activity (29 agent swaps, 0 fans); cap at Q4 2:37 = cappedAt 03:11:50, budget; 69.5% = /nights closed 0.6948; tie at 83 = /history 03:16:21. Chart drawn from /history by r11/voice/media/make-atl-bos-chart.cjs, footer set to PLAY_MONEY_NOTICE (packages/sdk/src/notice.ts), re-rendered 2026-11-30.
Bucks OKC@MIL nba-401910049, ET 11-28: 14.0% at 10 down = /nights/2026-11-28 low 0.1402 Q2 3:05 44-54; 119-111, 92.8% = /nights closed 0.9283; 45 s left = lastAgentTradeTs 03:13:01, /history Q4 0:45; agent only = activity (51 swaps, 0 fans); 04:00:29 and 04:15:33 = devnet blockTime of propose 67TFTL5x and finalize rBw87t1N; end_ts 04:00:00 = endTs 1795924800; hash = sha256 of /evidence = resolutions[0].evidenceHash.
Pacing live ~17:55 on 11-28 = ledger (4668643). 15 of 15 = ledger 2026-11-30 00:10, 05:01.
Night table, 655, 973, 1 fan swap, 26 markets, 7/0/0 capped ('a cap': six budget, one swaps, MIA@NYK 40 of 40) = /games/{id} activity for each game of /nights/2026-11-27..29. 38 of 38 = /record. 12 shakedown = r11/facts.md. Six before Q4, close games, 37.3% from Q3 6:38, 9 s = r11/night-2026-11-27.md, r11/voice/story-bible.md. Knicks 23 down in Q2, 9 down at the freeze = /games/nba-401909326/history: MIA max lead 23 at 01:00:32 Q2 54-31; last price change 01:40:30 at Q3 6:38 70-61; after the last price change 01:40:30 NYK led 92-91 and 94-93, tied 93-93 and 95-95 in Q4 (r11 note said 'cut to 2', wrong).
3-Night Fans (human wallets, at least 3 different nights), target 100, ET 11-27..12-10 = docs/metrics.md; 0 = activity.fans (one wallet, one night).
1,000 mUSDC = seedUsdc; faucet button 'Get 1,000 play mUSDC' = apps/web/lib/wallet-copy.ts FAUCET_BUTTON; end_ts 3 h = apps/keeper/src/planner.ts, spikes/src/end-ts.ts; JASA 1994 paper = packages/sdk/src/model/win-probability.ts (Brownian model), DOI from Crossref; Elo K 20, home 100 = packages/sdk/src/model/elo.ts; 15 s, 10 s horn = apps/keeper/src/planner.ts; 900 s = Config, docs/runbook.md.
268 games, 2 h 32 min, 36, 5 = spikes/src/end-ts.ts on spikes/data, r11/facts.md. Heat 10 s = /games/nba-401909326/history 02:44:50 Q4 0:10 106-105, tip 00:00. Halts 3-10 s, median 5 s = story-bible. A third of depth = r11/facts.md. 2%, 1% = pm-AMM, docs/spikes.md.
Agent numbers (60 s, 90 s, 4/2 points, 100/2,000/60, 10% OT, 8 reads, 120/20 s, 10%/55%) = apps/keeper/src/agent/config.ts, pace.ts. Simulation = output of `pnpm --filter @horagon/keeper exec tsx scripts/agent-pace.ts --only baseline,agent` at 0fa2065, 2026-11-30 (Q4 gap baseline 19.7/25.0, agent 6.1/9.6; flips 59/43 vs 0/0; cap out < Q4 6/6 vs 0/0). 0 of 15 capped = cappedAt null.
Practice 6x, back to back since 05:22 on 11-30 = docs/runbook.md, ledger. Game page image = headless Edge screenshot of /game/practice-401910015pd on 2026-11-30 ~08:28 (Q2 8:21, BOS 40 DEN 30, price 27%, model 28%), docs/media/practice-game-page.png. 1% creator fee per swap into the PDA treasury = docs/spikes.md S2. Running revision = /api/v1/health `version`.
14 of 14 = scripts/check-claims.mjs, 2026-11-30. S1/S3a/S5 figures = spikes/results, packages/sdk/test/fixtures/s1-swaps.json, previous README.
3,410 tests, 19 skipped = pnpm test at 0fa2065, this worktree, 2026-11-30 ~07:25.
Sponsor limits = packages/api/src/sponsor/validate.ts, spike S3a; 2,986,880 and +1,488,440 = docs/spikes.md S3a. Upgrade authority = ops/check-upgrade-authority.mjs, 2026-11-30.
77-81% = Pew chart data table (sports / all topics on Kalshi, $M): May 12,981.4/16,813.8 = 77.2%, Jun 26,610.4/33,002.6 = 80.6%, Jul 31,395.7/40,103.1 = 78.3%. API errors table = docs/errors.md (packages/api/src/problem.ts STATUS_BY_CODE). First commit = git log e8ff40d; a42801b = merge of the tier0 branch (spike report 7be6a0e). Deadline = hackathon page, ledger.
-->
