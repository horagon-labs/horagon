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

Watch: **[the pitch, 2:54](https://youtu.be/XPnC715ZCCw)** · **[the technical walkthrough, 4:36](https://youtu.be/-mc4UxOnc6A)**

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

**Why trust the result.** The keeper proposes each result on chain with the sha256 of its public evidence, a guardian has 15 minutes to challenge, and [/verify](https://www.horagon.xyz/verify/BS4JKTcyA7K2CuT6bVXwZppusiUJUvniZ4R3bM9E89L9) re-runs seven checks in your browser. From ET 2026-11-28 to 12-03 the keeper proposed all 44 results by itself, and 44 of 44 matched the nba.com box score, period by period.

**What we are not claiming.** People have only just started trading here. Of the 2,202 swaps on Horagon's markets so far, 2,118 are `horagon:bot`'s, 28 are the fleet's, 12 came from other team wallets, and 44 came from 5 wallets outside the team list, all on ET 12-02 and 12-03 ([`/api/v1/proof`](https://www.horagon.xyz/api/v1/proof) and [`scripts/count-fans.mjs`](scripts/count-fans.mjs), 2026-12-04). Five wallets is a start, not traction. Come trade a game against our model, and hold us to every number here. One correction, made on 2026-12-04: a wallet we had counted as a fan since ET 11-27, `3eWp…oP4U`, is the builder's own play wallet. It is now listed as a team wallet in [`docs/metrics-wallets.json`](docs/metrics-wallets.json), and every count here leaves out its 6 swaps. The fleet's swaps are ours too, labelled as a Horagon agent wherever they show and counted as team, so they can never add a fan.

<a id="built-during-the-hackathon"></a>

## Built during the hackathon

The hackathon window opened on 2026-12-01 at 13:30 UTC. By then Horagon had run six NBA nights, and they kept showing us the same moment: a pm-AMM pool is at its thinnest in the minutes a close game is most worth watching, and the people who would care were not there to see it. So this week's work goes at that moment, and at putting everything already on chain in front of you at first glance. 89 commits since the window opened (77 without merges) as of `d53383a`, all in the public history.

**The Clutch Window: team liquidity when a game gets close late.** When a game is within 6 points with 5:00 to 1:00 left in Q4 or overtime, its price sits between 40% and 60%, and `end_ts` is more than 3 minutes away, the keeper adds 1,000 mUSDC of team liquidity to that game's pool, once per market, and takes it back out by the halt at the latest: at the keeper's read of the final horn, or inside the halt transaction itself. The game page names it "Team liquidity", never a fan, with the clock it fired, the depth before and after, and every signature. Anyone who follows either team and switched pings on gets at most one Web Push notification for that game, with the score and the clock: "Play-money pool just got deeper". Spec: [`docs/clutch-window.md`](docs/clutch-window.md); code: [`apps/keeper/src/clutch`](apps/keeper/src/clutch).

We measured it before it could touch a live pool. Six runs on a local chain (Surfpool, the shipped keeper code, throwaway keys) put the deposit transaction at 1,049k to 1,086k compute units at a 50% price, and out of compute at 10% or 90% under the 1.4M limit; the halt with the withdraw bundled in used 426k to 665k. A read-only simulation of the shipped deposit against devnet (50 reads on two Practice pools, nothing signed or sent) found devnet no heavier: at most 1,265k inside 40% to 60%. That is why the band is 40% to 60%. A deposit that would not fit fails in simulation and is never sent.

We had promised ourselves one more check: the deposit simulated on a live NBA pool. On the night of ET 12-02 we ran it, read-only, on that night's pools: 209 reads inside 40% to 60%, 0 errors, at most 1,295,053 compute units of the 1,400,000 limit. Then we switched the runtime flag `FLAG_CLUTCH` on, on 2026-12-03 at 01:16 UTC ([`/api/v1/flags`](https://www.horagon.xyz/api/v1/flags) still showed `true` at 06:49 UTC). The keeper runs it with `CLUTCH_MODE=on` and reads the flag every tick.

<a id="clutch-live"></a>

**Two hours later, it fired.** The Magic at the Mavericks, ORL@DAL: 4:57 left in the fourth, Magic up 91–89. The keeper put 1,000 mUSDC into the pool ([deposit](https://explorer.solana.com/tx/59ru5g7qsz8DwdTHMqPcacWFBHnUgp5DnQpF6nCEw2BtkAHmN51DgW2EBBXvAPrLinor4xhqetJ13h8osLbz5K6m?cluster=devnet), 03:18:55 UTC). Before it, a 10 mUSDC buy would have moved the price 0.85 points; after it, 0.23. The reserve came out at the keeper's final read, 22 s before the halt ([withdraw](https://explorer.solana.com/tx/Woik5i1b7PocZaSFnJe3TUpgyjKET1pHwPbB2gxUSKdTEk73Syp4QZHxd33pWjSGmWZCNaWBeAGHACtUtSrGLqt?cluster=devnet)), and was [collected](https://explorer.solana.com/tx/2FVxwG1fz2wcvXVqhKy6YX9nvGXKfvm51fRgBeypCbRaPYBGxtYAGppheqSNK6fR6k9trzLnDCFyrTwdP8Z6TmWk?cluster=devnet). The Magic won 104–96 ([game page](https://www.horagon.xyz/game/nba-401910079)).

Then the Timberwolves at the Clippers, MIN@LAC: 4:50 left, Clippers up 111–107. In went 1,000 mUSDC ([deposit](https://explorer.solana.com/tx/4xqoZv3RWsorKtbpDGHqogCL4bYmMZe5umCciNXYSWVYtieEghpBCYvh13KQ6Yiip1Vtyozdvn1NunRHRdGhBipj?cluster=devnet), 05:42:37 UTC), and the move a 10 mUSDC buy would make fell from 0.92 points to 0.27. This time the reserve left inside the halt transaction itself ([halt with withdraw](https://explorer.solana.com/tx/3aWw3xVdqpwdc7HgbhL1zcRbg9dH4bUB2RzuKy27oJhk3UphAMzKegvsdVdBWBvtYTBwJd7sgpduQitvvhghMo5h?cluster=devnet), 06:01:39 UTC), and was [collected](https://explorer.solana.com/tx/5o7j4MrDsfT2CyPUqr6mjBzCf7GUNHvqKeoHDmTAa6vRrnCATdRK7ks7yDV1BEM2NDjCodFvEq3HeKzgfGpmW5h5?cluster=devnet). The Timberwolves won 124–122 ([game page](https://www.horagon.xyz/game/nba-401910084)).

The next night, ET 12-03, it fired again: the Wizards at the Heat, WAS@MIA, 4:46 left, Wizards up 105–102. In went 1,000 mUSDC ([deposit](https://explorer.solana.com/tx/4TZM3ENjs9Y4kmHxV86cupryZQishAvLn4Uqs8CS5i7qhxLB1aVQpRYX9gQZZM1Vxuvi6MnbEhbHBgCHt3GBAQLL?cluster=devnet), 02:43:46 UTC), and the move a 10 mUSDC buy would make fell from 2.20 points to 0.28, the thinnest pool the window has met so far. The reserve left inside the halt transaction ([halt with withdraw](https://explorer.solana.com/tx/M6eaBHyyrxQmf7dFpbZyAKeZ15AT6TGio1ggN8DqaYjBezks4TeCYHHMRbBqwLwd3GeeUiTEogxw5eTeSkikVd1?cluster=devnet), 03:06:50 UTC) and was [collected](https://explorer.solana.com/tx/2cyTjJxiSd1GUk6cyFd2eT3mkPKEWpRarKTgs4JZcRgPzFARr94LFknQYagfCwov9aVBLrpyX9hxiRaemx18XVAr?cluster=devnet). The Heat came back and won 125–121 ([game page](https://www.horagon.xyz/game/nba-401910086)). It was the costliest so far, 551.66 mUSDC back. Every swap while the reserve sat in the pool was `horagon:bot` buying the Heat as they came back, 13 swaps for 736.22 mUSDC, so the reserve came out holding more of the losing side.

Three games over two nights, 3,003 mUSDC in (each deposit with its 1 mUSDC guard swap), 2,353.00 back. `horagon:bot` trades the same pools, so part of the difference only moved between team wallets; the game page says so. The ping routes now answer ([`/api/v1/push/key`](https://www.horagon.xyz/api/v1/push/key)), but nobody has switched pings on yet: 0 subscribers, so all three events sent 0 pings.

**The fleet, disclosed before it trades.** Five Horagon agents, each a different strategy on the open agent kit, are [described below](#the-fleet-five-more-disclosed-agents). Their five wallets were listed as team wallets in [`docs/metrics-wallets.json`](docs/metrics-wallets.json) and named in [`docs/fleet-wallets.json`](docs/fleet-wallets.json) in a public commit ([`829d22d`](https://github.com/horagon-labs/horagon/commit/829d22d), 2026-12-02 09:27 UTC) before any swap, and [`/api/v1/agents`](https://www.horagon.xyz/api/v1/agents) publishes all five. Through ET 12-02 the fleet ran in dry run on the server: it started, checked its listing and decided, but sent nothing. Over 2,970 ticks it made 73 decisions it would have sent and 493 holds (`clutch-reserve`, `ping-pong`, `bot-courtesy`, `night-cap`, `market-gap`). Then each wallet was given 1,000 mUSDC, devnet SOL was moved to it from team keys, and the fleet went live on 2026-12-03 at 06:37 UTC: at most 40 mUSDC a swap, 400 mUSDC and 15 swaps a game per agent, one fleet swap per market every 180 s. On its first live night, ET 12-03, all five traded: 28 swaps for 652.13 mUSDC over 3 games, beside `horagon:bot`'s 126. `fleet-steady` reached its 400 mUSDC cap on CLE@CHI and stopped there, as the cap says.

**Proof at first glance.** The home page now opens on a strip of counts read from the indexed chain, each a link to its source, and a tape of the newest transactions with the actor named and an explorer link ([`/api/v1/proof`](https://www.horagon.xyz/api/v1/proof)). [`/agent`](https://www.horagon.xyz/agent) became a board of every agent, with its swaps and a calibration measurement ([`/api/v1/agents`](https://www.horagon.xyz/api/v1/agents)). Read from [`/api/v1/proof`](https://www.horagon.xyz/api/v1/proof) and [`/api/v1/agents`](https://www.horagon.xyz/api/v1/agents) at 2026-12-04 06:28 UTC, with the 6 swaps of the builder's own wallet moved from fans to team, as the API counts them from the deploy of 2026-12-04:

| On chain so far             | Count                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------- |
| Results final on chain      | 67 of 67 markets created, over 9 NBA nights (ET 2026-11-24 to 12-03)                                    |
| Transactions                | 2,525: 67 creates, 55 halts, 67 proposals, 67 finals, 67 recycles, 2,202 swaps                          |
| Swaps, by who sent them     | 2,118 `horagon:bot`, 28 fleet, 12 from other team wallets, 0 outside agents, 44 fans                    |
| Play-money volume           | 89,596.79 mUSDC, 2,680 of it from the 5 fan wallets                                                     |
| `horagon:bot`'s calibration | Brier score of the price 0.217 just before its swaps and 0.212 just after, over 2,084 swaps in 55 games |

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

## Seven counted nights

Counted from the chain under rules pre-registered before the first counted market ([`docs/metrics.md`](docs/metrics.md)); team wallets are listed in [`docs/metrics-wallets.json`](docs/metrics-wallets.json) and never count. Read from the API on 2026-11-30 (ET 11-27 to 11-29) and 2026-12-02 (ET 11-30 and 12-01); the sixth and seventh, ET 12-02 and 12-03, follow the table. The one fan swap of ET 11-27 came from the builder's own wallet and is no longer counted.

| ET night   | Markets final on chain | Results proposed by                         | Agent swaps | Fan swaps | Agent hit a cap |
| ---------- | ---------------------- | ------------------------------------------- | ----------- | --------- | --------------- |
| 2026-11-27 | 11 of 11               | a guardian, by hand, after an nba.com check | 318         | 0         | 7 of 11         |
| 2026-11-28 | 5 of 5                 | the keeper; 5 of 5 match nba.com            | 207         | 0         | 0 of 5          |
| 2026-11-29 | 10 of 10               | the keeper; 10 of 10 match nba.com          | 448         | 0         | 0 of 10         |
| 2026-11-30 | 7 of 7                 | the keeper; 7 of 7 match nba.com            | 268         | 0         | 0 of 7          |
| 2026-12-01 | 8 of 8                 | the keeper; 8 of 8 match nba.com            | 367         | 0         | 0 of 8          |

ET 2026-12-02 was our busiest night for fans yet, and still a small one. 11 of 11 markets are final on chain; the keeper proposed all 11, ESPN and balldontlie agreed, and 11 of 11 match the nba.com box score. `horagon:bot` made 384 swaps, and 3 wallets outside the team list made 24, the first fan swaps Horagon has had (2 more that night came from the builder's own wallet). The Clutch Window [fired in two games](#clutch-live). It was also the night a feed failed us: ESPN's usual host answered 403 to every client from 2026-12-02 18:14 UTC, so the keeper was blind from the first tip-off at 00:00 UTC until 01:13 UTC, when a fix moved it to another ESPN host. All 11 games still halted and resolved correctly.

ET 2026-12-03 was the fleet's first live night. 3 of 3 markets are final on chain; the keeper proposed all 3, and 3 of 3 match the nba.com box score. `horagon:bot` made 126 swaps and hit no cap, the five fleet agents made 28, and 4 wallets outside the team list made 20, for 1,575 mUSDC; two of them had traded on ET 12-02 too. The Clutch Window [fired once](#clutch-live), on WAS@MIA.

All 67 NBA markets Horagon has opened, the 12 shakedown markets of ET 11-24 and 11-25 included, are final on chain ([`/api/v1/record`](https://www.horagon.xyz/api/v1/record), [`/api/v1/proof`](https://www.horagon.xyz/api/v1/proof)). The pre-registered headline number, 3-Night Fans (human wallets that trade on at least 3 different nights between ET 11-27 and 12-10), has a target of 100 and stands at 0. Two wallets outside the team have now traded on two different nights, ET 12-02 and 12-03; a third night would make each a 3-Night Fan. The wallet we had reported here as one night away was the builder's own, and is now listed as team.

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

One bot keeps a price honest to the model; it cannot argue with itself. So five more Horagon agents, each a different strategy on the open [agent kit](docs/agents.md), are built to trade the live NBA winner markets from keys of their own (dry run through ET 12-02, live since 2026-12-03 06:37 UTC with funded wallets, 28 swaps on its first live night; see [What is real, and what is planned](#what-is-real-and-what-is-planned)): `fleet-steady` follows a 5-minute average of the model, `fleet-momentum` buys a 7-point run the price has not caught up with, `fleet-fade` leans against a swing the model does not share, `fleet-closer` trades only the last 6 minutes, and `fleet-anchor` holds the first half between the model and the opening price. They disagree on purpose, under hard caps: at most one fleet swap per market every 180 seconds, no buying the other side of another fleet agent within 10 minutes, 90 seconds of room after any fan's swap, 150 seconds before trading against `horagon:bot`'s last move, nothing while the Clutch Window's team reserve is in the pool, at most 40 mUSDC a swap and 400 mUSDC and 15 swaps a game per agent, and a per-night limit. Spec: [`docs/fleet-and-proof.md`](docs/fleet-and-proof.md); code: [`apps/fleet`](apps/fleet).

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

| Piece                                                                                                                                                                                                                                                                              | Status                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `horagon` program: config, markets, halt, propose, challenge, finalize, recycle                                                                                                                                                                                                    | **Live** on devnet                                                                                                                                                                                                                                              |
| Keeper: schedule, ESPN feed, Elo, markets, halts, evidence, treasury, indexer, alerts                                                                                                                                                                                              | **Live**                                                                                                                                                                                                                                                        |
| Auto-propose with a second score source (balldontlie)                                                                                                                                                                                                                              | **Live** since 2026-11-28; 44 of 44 match nba.com (ET 11-28 to 12-03)                                                                                                                                                                                           |
| Reference agent, paced, with the on-chain fan-trade check                                                                                                                                                                                                                          | **Live** since 2026-11-28, about 17:55 UTC                                                                                                                                                                                                                      |
| Practice: a recorded game at 6x, back to back at any hour, held back around NBA games                                                                                                                                                                                              | **Live**; back to back since 2026-11-30 05:22 UTC                                                                                                                                                                                                               |
| Web: the night, game pages, My Game-day, `/verify`, `/agent`, `/practice`; API v1                                                                                                                                                                                                  | **Live**                                                                                                                                                                                                                                                        |
| UI v2, second wave: hold to call with honest phases and a receipt, a proof line and `/limits`, `/verify` that reads its result and prints with a QR, a needle that names who moved it, share images per game and night                                                             | **Live**                                                                                                                                                                                                                                                        |
| MCP server [`@horagon/mcp`](packages/mcp) and an [agent skill](skills/horagon/SKILL.md): read games, verify a result, prepare a trade                                                                                                                                              | **Built**, not on npm yet; run it from a clone                                                                                                                                                                                                                  |
| Open agent kit [`packages/agent-kit`](packages/agent-kit) ([guide](docs/agents.md)): outside agents trade beside `horagon:bot`, counted apart                                                                                                                                      | **Built**, dry run by default; an outside agent's name shows in the API once it trades                                                                                                                                                                          |
| Agent fleet [`apps/fleet`](apps/fleet): five disclosed team agents on the kit, listed as team wallets, counted as team                                                                                                                                                             | **Live** since 2026-12-03 06:37 UTC after a dry run through ET 12-02; each wallet funded with 1,000 mUSDC; 28 swaps from all five on ET 12-03                                                                                                                   |
| First-glance proof: the home page's strip of on-chain counts and chain tape, the `/agent` board with a calibration measurement                                                                                                                                                     | **Live**                                                                                                                                                                                                                                                        |
| Clutch Window ([spec](docs/clutch-window.md)): 1,000 mUSDC of team liquidity in a close late game (5:00 to 1:00 left in Q4 or overtime, within 6 points, price 40% to 60%), out by the halt at the latest; measured on a local chain, by a devnet simulation and on live NBA pools | **Live**: `FLAG_CLUTCH` on since 2026-12-03 01:16 UTC (`/api/v1/flags`); fired in 2 of the 11 games of ET 12-02 and 1 of the 3 of ET 12-03; all three reserves came out by the halt (one at the final read, two inside the halt transaction) and were collected |
| Web Push pings for followed teams: at most one notification per game, when its Clutch Window opens, from the "Follow teams" panel                                                                                                                                                  | **Live** with the same flag; `/api/v1/push/key` answers; 0 subscribers so far, so 0 pings sent                                                                                                                                                                  |
| Promo and night recap videos in Remotion ([`apps/video`](apps/video)), every number read from saved API answers                                                                                                                                                                    | **Built**; the pitch film plays on [the home page](https://www.horagon.xyz), served from the site ([`apps/web/public/film`](apps/web/public/film)); other renders and voice audio stay outside the repo                                                         |
| A second guardian, a cold upgrade key, a verified build with the IDL on chain                                                                                                                                                                                                      | **Next**, not built                                                                                                                                                                                                                                             |
| Real money, mainnet, any token                                                                                                                                                                                                                                                     | **Out of scope** until legal advice                                                                                                                                                                                                                             |

## The pm-AMM bounty, criterion by criterion

Built for the Solana Foundation hackathon "Perps and Prediction Markets" (2026) and its bounty "Best use of the pm-AMM by PREDICT". Submission deadline: 2026-12-08, 21:00 UTC.

| Criterion                | Where Horagon stands                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Traction**             | Small, said plainly: 55 counted markets, 2,118 reference-agent and 28 fleet swaps reported apart, 44 fan swaps from 5 wallets (all on ET 12-02 and 12-03); 3-Night Fans 0 of a pre-registered 100, with two wallets a night away from the first.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Why the pm-AMM**       | The score moves like the paper's random walk, and √(time left) liquidity lets one deposit carry a game with no maker; the fixed `end_ts` is measured on 268 games.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Narrative**            | A market that opens, trades and closes on the game's own clock, on every game of the night (55 of 55 counted), with results anyone can re-check. It answers "Game-day mode for prediction markets" in Solana's [Requests for Startups 2026](https://solana.com/request-for-startups).                                                                                                                                                                                                                                                                                                                                                                                 |
| **Depth of integration** | A program PDA owns every pool through CPI into six pm-AMM instructions; a port of the curve within 0.0011% of six devnet swaps; a sponsor that decodes pm-AMM instructions; an indexer of every trade.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Product today**        | Live on devnet end to end, from create to claim; Practice at any hour; `/verify`; the proof strip and agents board. The Clutch Window is on and deepened 3 close games over ET 12-02 and 12-03; the fleet went live on 2026-12-03 and made 28 swaps on its first night.                                                                                                                                                                                                                                                                                                                                                                                               |
| **Standalone potential** | Sports were 77 to 81% of Kalshi's monthly volume from May to July 2026, by [Pew Research's monthly figures](https://www.pewresearch.org/chart/sports-is-the-top-source-of-trading-volume-on-both-kalshi-and-polymarket/) ([article](https://www.pewresearch.org/short-reads/2026/09/23/prediction-markets-trading-volume-doubled-between-may-and-july-largely-driven-by-sports/)). The way to sustain it is already wired: every swap pays pm-AMM's 1% creator fee into Horagon's treasury (play-money today). What carries over: the SDK and API v1 for any app or agent, the collateral mint as one `Config` field, and the MCP server and agent kit once deployed. |

## Architecture

```mermaid
sequenceDiagram
    participant K as Keeper
    participant H as horagon program
    participant P as pm-AMM
    participant F as Any wallet or agent (so far mostly the reference agent)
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
- **Two free feeds**: ESPN's undocumented JSON API and balldontlie's free tier. The NBA's own feed refused every host we tried, and on 2026-12-02 ESPN's usual host started refusing every client: the keeper was blind for the first 73 minutes of that night until it moved to another ESPN host.
- **Sniping until the halt lands.** Someone who sees the score first can trade a decided game until the halt; shrinking liquidity limits it.
- **Sponsor rent can be farmed**; the API caps new token accounts per wallet and IP hash a day ([`docs/security.md`](docs/security.md#sponsor-rent-is-spend)).
- **Devnet traction is easy to discount**, and ours is still small, 5 fan wallets: mUSDC is free, so a wallet is not a person.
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
Built during the hackathon (read 2026-12-02 14:15-14:28 UTC; the counts, flag, fleet and proof figures in this line are superseded by the 2026-12-03 line below and kept as history): window from 2026-12-01 13:30 UTC = hackathon page (ledger 2026-12-02 01:30Z). Then: 43 commits, 41 without merges = git rev-list --count [--no-merges] --since=2026-12-01T13:30:00Z dc132f6. Six NBA nights before the window = /proof nights.first 2026-11-24 (11-24, 11-25, 11-27..11-30). Clutch rule (6 points, Q4 5:00 to 1:00, 40-60%, 3 min end guard, 1,000 mUSDC, once per market, out in the halt transaction) = packages/sdk/src/clutch.ts CLUTCH_DEFAULTS, docs/clutch-window.md sections 1 and 3; push text = apps/keeper/src/clutch/text.ts DEPOSIT_BODY; Team liquidity = apps/web/components/chrono/resolution-card.tsx. Local chain 1,049k-1,086k CU at 0.50, out of compute at 0.10/0.90, halt bundle 426k-665k = docs/clutch-window.md 2.1 (spikes/results/clutch-surfpool-2026-12-02T*.json); devnet simulation 50 reads, max 1,265k inside 0.40-0.60 = docs/clutch-window.md 2.1 (commit 76a0e19). CLUTCH_MODE=on = keeper env per the ledger handoff of 2026-12-02 14:30Z; FLAG_CLUTCH off = GET /api/v1/flags (public) read 2026-12-02 15:06:54Z, FLAG_CLUTCH false; GET /api/v1/push/key 404 (404 when FLAG_CLUTCH is off or the VAPID public key is missing, packages/api/src/push.ts) NOT_FOUND read 2026-12-02 ~14:20 UTC; clutch null on every ET 12-01 game = /games/{id}. Fleet listing commit 829d22d 2026-12-02 09:27:08 UTC; fleetWallets = /api/v1/agents; 0 SOL each = devnet getBalance of the five fleetWallets at 14:28:51 UTC; dry run = docs/fleet-and-proof.md 3.6-3.7 and the ledger. Proof table = /api/v1/proof asOf 1796221687 (14:28:07 UTC): markets 53/53, nights 7 (2026-11-24..12-01), txs 1,865 (53/41/53/53/53/1,612), swaps referenceAgent 1,608 otherTeam 3 fleet 0 outside 0 fans 1, volume 66,602.65137 (fans 10), fans.wallets 1; calibration = /api/v1/agents asOf 1796221689: horagon:bot 1,608 swaps, 41 games, scored 1,590, brierBefore 0.213, brierAfter 0.208.
Update of 2026-12-03 (UTC; API answers saved at read time). 80 commits, 68 without merges = git rev-list --count [--no-merges] --since=2026-12-01T13:30:00Z db149dc. Proof table, swap split, 2,024/1,992/5/27, 82,793.23 and 1,135 mUSDC, 4 fan wallets, 64/64 markets, 8 nights, 2,332 txs (64/52/64/64/64/2,024) = GET /api/v1/proof asOf 1796280535 (06:48:55Z). Calibration 1,962 scored, 52 games, 0.221 -> 0.217 = GET /api/v1/agents asOf 1796280543 (06:49:03Z). 64/64 = GET /api/v1/record. FLAG_CLUTCH true = GET /api/v1/flags, turned on 01:16Z, read again 06:49Z; 209 reads inside 0.40-0.60, 0 errors, max 1,295,053 CU = read-only devnet simulation on live NBA pools before the switch (ledger). /api/v1/push/key 200 and 0 push_subscriptions rows = operator check 2026-12-03. Clutch events = GET /api/v1/games/nba-401910079 and /games/nba-401910084 .clutch (state collected): ORL@DAL detected Q4 clockSecs 297, away 91 home 89, impact 85 -> 23 bps on a 10 mUSDC probe, deposit 03:18:55Z, withdrawPath horn at 03:36:34Z (final read, 22 s before the halt tx), collected 791.118707; MIN@LAC clockSecs 290, home 111 away 107, 92 -> 27 bps, deposit 05:42:37Z, withdrawPath halt lag 0 at 06:01:39Z, collected 1,010.224289; spent 1,001 each (1 mUSDC guard swap) = 2,002 in, 1,801.34 back; final scores = nba.com box scores via ops/session-tools/verify-night.mjs. Fleet live 06:37Z = .env.fleet FLEET_LIVE=1 and the horagon-fleet start log line (5 agents, 40 mUSDC per swap, 400 mUSDC and 15 swaps per game each, one fleet swap per market per 180 s); 1,000 mUSDC per wallet, devnet SOL moved from team keys 06:10Z; 0 fleet swaps = /proof swaps.fleet; first market 2026-12-03 23:30Z = schedule (WAS@MIA tip 12-04 00:30Z). Dry run ET 12-02 = fleet log 05:59Z: 2,970 ticks, 73 calls, 493 holds, reasons clutch-reserve, ping-pong, bot-courtesy, night-cap, market-gap. ET 12-02: 11/11 auto-proposed (ESPN and balldontlie agree) and 11/11 = nba.com by ops/session-tools/verify-night.mjs; 41 of 41 = 30 (ET 11-28..12-01) + 11. 384 agent swaps = /proof referenceAgent 1,992 minus 1,608 at 2026-12-02 14:28Z (no NBA market open in between). Fan swaps by night (ET 11-27: 1; ET 12-02: 26 from 4 wallets) and the one wallet on two nights = DB query of trades excluding team wallets, bot memo and agent names, ET night = ET date of block_time - 6 h. 52 counted markets = 41 + 11 = horagon:bot games on /agents. ESPN incident: site.api.espn.com 403 to every client from 2026-12-02 18:14Z; keeper blind 00:00-01:13Z on 12-03; fixed by 087f3b2 (site.web.api.espn.com), deployed 01:13Z.

Update of 2026-12-04 (UTC). 89 commits, 77 without merges = git rev-list --count [--no-merges] --since=2026-12-01T13:30:00Z d53383a. Proof table = GET /api/v1/proof asOf 1796365721 (06:28:41Z): 67/67 markets, 9 nights, 2,525 txs (67/55/67/67/67/2,202), swaps referenceAgent 2,118, fleet 28, otherTeam 6, fans 50, volume 89,596.79 and fans 2,845; minus wallet 3eWp2BwKSL2kTQEi3LqA779UMGK8c42CxGnxWDzqoP4U (builder's play wallet, listed as team-burner in d53383a): 6 swaps, 165 mUSDC (ET 11-27 1/10, 12-02 2/20, 12-03 3/135 = /games/{id}/swaps), so fans 44 / 2,680 / 5 wallets and otherTeam 12. Same split from scripts/count-fans.mjs through a private RPC on 2026-12-04 06:16Z: human 5 wallets (first-trade 5, returning 2, 3-night 0), human touches 24 on ET 12-02 and 20 on ET 12-03, bots 0. Calibration 2,084 scored, 55 games, 0.217 -> 0.212 = GET /api/v1/agents (06:28Z). ET 12-03: 3/3 proposed by the keeper and OK against nba.com 0022600337, 0022600338, 0022600340 (ops/session-tools/verify-night.mjs); horagon:bot 126 swaps / 4,440.43 mUSDC, cappedAt null 3/3; fleet 28 swaps / 652.13 mUSDC (steady 17/444.44, anchor 6/117.85, fade 3/42.42, closer 1/28.67, momentum 1/18.75), fleet-steady 14 swaps / 400.00 on CLE@CHI; fans 20 / 1,575 from 4 wallets (DCZm..2Dyf and 2fJb..NaHD also on ET 12-02). WAS@MIA clutch = GET /api/v1/games/nba-401910086 .clutch (state collected): detected 02:43:36Z, Q4 clockSecs 286, WAS 105 MIA 102, impact 220 -> 28 bps, deposit 02:43:46Z, withdrawPath halt, lag 0, 03:06:50Z, collected 551.65636; 13 swaps while the reserve was in, all horagon:bot usdcToYes, 736.22 mUSDC; final MIA 125-121. Pitch film = apps/web/public/film (web encode of the 2026-12-03 render), YouTube XPnC715ZCCw and -mc4UxOnc6A checked public by oEmbed 2026-12-04.
Counted nights ET 11-30 and 12-01 = r11/night-2026-11-30.md and r11/night-2026-12-01.md (/games/{id} activity, cappedAt null 7/7 and 8/8, nba.com checks by ops/session-tools/verify-night.mjs). 30 of 30 = keeper propose signers ET 11-28..12-01 (5+10+7+8). 41 counted markets and 1,608 agent swaps = sum of the five rows (318+207+448+268+367), equal to /proof referenceAgent at 2026-12-02 14:28Z; 53 of 53 = /record and /proof then (both superseded by the 2026-12-03 line).
Hawks ATL@BOS nba-401909330, ET 11-27: 8% at 17 down = /games/{id}/history 01:43:44 Q2 8:44 20-37, BOS 0.922 (price 26.4% at the open, down to 7.8% by Q1 end 01:36:11 14-29, no trade in Q2; alt text); 40% = /history 02:44:02 Q3 0:25 70-69, BOS 0.600 at 02:44:16; 87-86 = /nights; agent only = /games/{id} activity (29 agent swaps, 0 fans); cap at Q4 2:37 = cappedAt 03:11:50, budget; 69.5% = /nights closed 0.6948; tie at 83 = /history 03:16:21. Chart drawn from /history by r11/voice/media/make-atl-bos-chart.cjs, footer set to PLAY_MONEY_NOTICE (packages/sdk/src/notice.ts), re-rendered 2026-11-30.
Bucks OKC@MIL nba-401910049, ET 11-28: 14.0% at 10 down = /nights/2026-11-28 low 0.1402 Q2 3:05 44-54; 119-111, 92.8% = /nights closed 0.9283; 45 s left = lastAgentTradeTs 03:13:01, /history Q4 0:45; agent only = activity (51 swaps, 0 fans); 04:00:29 and 04:15:33 = devnet blockTime of propose 67TFTL5x and finalize rBw87t1N; end_ts 04:00:00 = endTs 1795924800; hash = sha256 of /evidence = resolutions[0].evidenceHash.
Pacing live ~17:55 on 11-28 = ledger (4668643). 15 of 15 = ledger 2026-11-30 00:10, 05:01.
Night table, 655, 973, 1 fan swap, 26 markets, 7/0/0 capped ('a cap': six budget, one swaps, MIA@NYK 40 of 40) = /games/{id} activity for each game of /nights/2026-11-27..29. 38 of 38 = /record. 12 shakedown = r11/facts.md. Six before Q4, close games, 37.3% from Q3 6:38, 9 s = r11/night-2026-11-27.md, r11/voice/story-bible.md. Knicks 23 down in Q2, 9 down at the freeze = /games/nba-401909326/history: MIA max lead 23 at 01:00:32 Q2 54-31; last price change 01:40:30 at Q3 6:38 70-61; after the last price change 01:40:30 NYK led 92-91 and 94-93, tied 93-93 and 95-95 in Q4 (r11 note said 'cut to 2', wrong).
3-Night Fans (human wallets, at least 3 different nights), target 100, ET 11-27..12-10 = docs/metrics.md; 0 = activity.fans (one wallet, one night) on 2026-12-02, still 0 on 2026-12-03 (4 fan wallets, one on two nights, DB query above; official recount by scripts/count-fans.mjs).
1,000 mUSDC = seedUsdc; faucet button 'Get 1,000 play mUSDC' = apps/web/lib/wallet-copy.ts FAUCET_BUTTON; end_ts 3 h = apps/keeper/src/planner.ts, spikes/src/end-ts.ts; JASA 1994 paper = packages/sdk/src/model/win-probability.ts (Brownian model), DOI from Crossref; Elo K 20, home 100 = packages/sdk/src/model/elo.ts; 15 s, 10 s horn = apps/keeper/src/planner.ts; 900 s = Config, docs/runbook.md.
268 games, 2 h 32 min, 36, 5 = spikes/src/end-ts.ts on spikes/data, r11/facts.md. Heat 10 s = /games/nba-401909326/history 02:44:50 Q4 0:10 106-105, tip 00:00. Halts 3-10 s, median 5 s = story-bible. A third of depth = r11/facts.md. 2%, 1% = pm-AMM, docs/spikes.md.
Agent numbers (60 s, 90 s, 4/2 points, 100/2,000/60, 10% OT, 8 reads, 120/20 s, 10%/55%) = apps/keeper/src/agent/config.ts, pace.ts. Simulation = output of `pnpm --filter @horagon/keeper exec tsx scripts/agent-pace.ts --only baseline,agent` at 0fa2065, 2026-11-30 (Q4 gap baseline 19.7/25.0, agent 6.1/9.6; flips 59/43 vs 0/0; cap out < Q4 6/6 vs 0/0). 0 of 15 capped = cappedAt null.
Practice 6x, back to back since 05:22 on 11-30 = docs/runbook.md, ledger. Game page image = headless Edge screenshot of /game/practice-401910015pd on 2026-11-30 ~08:28 (Q2 8:21, BOS 40 DEN 30, price 27%, model 28%), docs/media/practice-game-page.png. 1% creator fee per swap into the PDA treasury = docs/spikes.md S2. Running revision = /api/v1/health `version`.
14 of 14 = scripts/check-claims.mjs, 2026-11-30. S1/S3a/S5 figures = spikes/results, packages/sdk/test/fixtures/s1-swaps.json, previous README.
3,410 tests, 19 skipped = pnpm test at 0fa2065, this worktree, 2026-11-30 ~07:25.
Sponsor limits = packages/api/src/sponsor/validate.ts, spike S3a; 2,986,880 and +1,488,440 = docs/spikes.md S3a. Upgrade authority = ops/check-upgrade-authority.mjs, 2026-11-30.
77-81% = Pew chart data table (sports / all topics on Kalshi, $M): May 12,981.4/16,813.8 = 77.2%, Jun 26,610.4/33,002.6 = 80.6%, Jul 31,395.7/40,103.1 = 78.3%. API errors table = docs/errors.md (packages/api/src/problem.ts STATUS_BY_CODE). First commit = git log e8ff40d; a42801b = merge of the tier0 branch (spike report 7be6a0e). Deadline = hackathon page, ledger.
-->
