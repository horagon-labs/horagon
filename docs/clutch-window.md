# Clutch Window

Status: design spec, written 2026-12-02 (UTC) for branch `r-clutch` (from `main` b70f44f),
revision 2 after two adversarial reviews (section 17 lists what changed and what was rejected).
It is the source of truth for the build. A builder who must deviate updates the section of this
file that their lane owns (section 13) in the same commit, and says why.

Live since 2026-12-03 01:16 UTC (`FLAG_CLUTCH` on, keeper `CLUTCH_MODE=on`). It fired in two
games of ET 2026-12-02; section 18 records both events.

## 1. What it is

A pm-AMM pool thins out as the game ends: liquidity is `L_eff = L0 * sqrt(T - t)`, so it is at its
thinnest exactly when fans watch most. The Clutch Window is new work for this hackathon week. It
uses one late-game detector in the keeper, and when a game gets close late, two things happen:

1. **Team liquidity (the reserve).** The keeper adds 1,000 mUSDC of team liquidity to that game's
   winner pool, once per market. The pool is then deeper for the last minutes. The reserve is
   withdrawn when the market halts (in the halt transaction when the keeper halts, otherwise
   right after), at the final horn at the latest, and later collects what it is owed.
2. **Web Push.** Every browser that opted in and follows either team gets at most one notification
   for that game: "MEM 101 · PHI 99 · Q4 3:12", "Play-money pool just got deeper; open until our
   first read of the final.", which opens `/game/<id>`.

The game page and `GET /api/v1/games/{id}` show the event: the clock when it fired, the amount,
the measured depth before and after, how and when the reserve left, and the deposit and withdraw
signatures. The copy calls it team liquidity that is never counted as a fan.

Naming: users only ever read **"Team liquidity"**. The word "Clutch" on screen stays with the
display rule that already ships (`lib/chrono/clutch.ts`, Q4 ≤ 2:00). Code and alerts say
`clutch-reserve`, `clutch-*` and `push`.

Out of scope: a separate "clutch-window market" (the `kind 2` that `docs/metrics.md` mentions as a
possibility). No new market is created, so the metric rules are unchanged. There is no program
change and no deploy here: the build ships behind `CLUTCH_MODE` (keeper) and `FLAG_CLUTCH` (an
existing flag that nothing uses yet).

## 2. Facts read from the code

These facts shape the design. Each one was read from the file named.

| Fact                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Where                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `halt` withdraws **only the Authority PDA's** shares (`lp_shares(lp_position, market, authority)`), requires `status == Open` and Authority shares > 0, then sets `Halted`. An outside LP's share stays in the pool, and the code comment says so. With no outside LP, a halt leaves `total_lp_shares == 0`.                                                                                                                                                                                                  | `programs/horagon/src/lib.rs` `halt` (242–265)                                                                          |
| **A deposit into an empty pool is a first deposit:** it bootstraps `L_0` at the market's initial price (50/50), whatever the game state. `simulateLpDeposit` takes that branch when `totalShares <= 0`.                                                                                                                                                                                                                                                                                                       | IDL docs of `deposit_liquidity` and `initialize_market` (`vendor/pm-amm/src/idl/pm_amm.ts`); vendored `math.ts` 227–235 |
| `deposit_liquidity(amount)` is permissionless and has no slippage or status argument: accounts are `signer (w,s), market (w), collateral_mint, vault (w), user_collateral (w), lp_position (w) = ["lp", market, signer], system_program, token_program`. The signer pays the LpPosition rent.                                                                                                                                                                                                                 | `packages/sdk/vendor/pm-amm/src/idl/pm_amm.json`                                                                        |
| A later deposit adds `L_eff += amount / max(cX, cY)` at the current price, and mints shares in proportion to the L added. The vault covers the larger side; the smaller side's surplus is owed to the LP (`LpPosition.excess_yes/no`). The price does not move. At extreme prices `max(cX, cY)` is large: at p = 0.9 a deposit adds about 3.3x less `L_eff` than at 0.5.                                                                                                                                      | vendored `math.ts` `simulateLpDeposit` (244–252); IDL `LpPosition`                                                      |
| `withdraw_liquidity(shares_to_burn: u128)` pays **YES and NO tokens**, never mUSDC: `signer (w,s), market (w), collateral_mint, yes_mint (w), no_mint (w), lp_position (w), user_yes (w), user_no (w), token_program`. Withdrawing all shares closes the LpPosition and auto-claims residuals; a later `claim_lp_residuals` then fails 3012. It also pays the LpPosition's `excess_yes/no` (measured, 2.1). Past `end_ts` it is accepted until `finalize`; after it, 6000 `MarketAlreadyResolved` (measured). | IDL; `docs/spikes.md` S1 notes                                                                                          |
| With no shares left, swaps fail 6004 `InsufficientLiquidity`. At or after `end_ts`, swaps fail 6002 `MarketExpired`, and accrual has released every reserve to LPs as residuals.                                                                                                                                                                                                                                                                                                                              | `docs/spikes.md` S1; SDK `quoteSwap`, `rescaleReserves`                                                                 |
| `redeem_pair(amount)` burns `amount` YES + `amount` NO for `amount` mUSDC at any time. `claim_winnings` (after resolve) burns all YES and NO the signer holds and pays the winning side 1:1. `claim_lp_residuals` (signer not writable) pays pending residuals as YES/NO.                                                                                                                                                                                                                                     | SDK `pm-amm/ix.ts`; `lib.rs` `recycle`                                                                                  |
| `LpPosition` layout: discriminator 8, `owner` 32 (offset 8), `market` 32, `shares` u128 at offset 72, `collateral_deposited` u64, two u128 checkpoints, `bump`, `excess_yes` u64, `excess_no` u64 (145 bytes).                                                                                                                                                                                                                                                                                                | IDL; `lib.rs` `LP_SHARES_OFFSET`                                                                                        |
| Every keeper halt goes through `Keeper.halt` (`apps/keeper/src/tick.ts`); a person's halt goes through `horagon-ops halt` (`apps/keeper/src/ops/cli.ts` `halt`). Both send `program.ix.halt(...)` = [Authority YES ATA, Authority NO ATA, halt]. A halt alone measured 457k–473k CU on devnet, and 666k at an extreme price; on the local chain 394k–413k at 0.5 and 615k–638k at 0.02/0.98 (2.1).                                                                                                            | grep `ix.halt(`; `packages/sdk/src/program/constants.ts` 30–35                                                          |
| The planner never halts at or after `end_ts` for Final/horn/feed-silent; `postponed` and `not-started` can come later. The horn rule waits `HORN_HOLD_SECS` (10 s of feed time) on a period ≥ 4, clock 0 frame.                                                                                                                                                                                                                                                                                               | `apps/keeper/src/planner.ts` `haltRule`, 485–494                                                                        |
| The tick runs every 5 s and is strictly sequential (one `PeriodicLoop`, halts first). ESPN is read every 15 s. `TxSender.attempt` waits in `confirmTransaction({blockhash, lastValidBlockHeight})` until the blockhash expires (60–90 s) before `MAX_WAIT_MS` is consulted, so any awaited send can hold the tick that long.                                                                                                                                                                                  | `loop.ts`, `tick.ts` 626–643, `executor.ts` 131, 294, 426–428                                                           |
| `TxSender.send` checks `isDone` only between attempts. When `isDone` is true it returns `{signature: null, alreadyDone: true}`. A ProgramFailure on attempt 1 is thrown without calling `isDone`.                                                                                                                                                                                                                                                                                                             | `executor.ts` 214–229, 277–279                                                                                          |
| A null account read proves nothing about absence: the code base treats it as "maybe lagging".                                                                                                                                                                                                                                                                                                                                                                                                                 | `tick.ts` 1281, `cli.ts` 288, `executor.ts` header                                                                      |
| The keeper wallet **is** the attestor. It claims the faucet every hour and moves mUSDC to the treasury up to the next 36 h of seeds + 20% (`topUpTarget`); what is left stays in its mUSDC ATA.                                                                                                                                                                                                                                                                                                               | `treasury.ts` `treasuryTick`, 31–42                                                                                     |
| The indexer flags `externalLp` for any top-level `deposit_liquidity` whose user is not the Authority, and pages about it. It takes the user from `signers[1]` when there are two signers. Withdraws and residual claims are ignored.                                                                                                                                                                                                                                                                          | `indexer.ts` 286–305                                                                                                    |
| The attestor `H6kz…5jgx` is already in `docs/metrics-wallets.json` `teamWallets`, and fan counting counts swaps by non-team wallets only.                                                                                                                                                                                                                                                                                                                                                                     | `docs/metrics-wallets.json`, `docs/metrics.md`                                                                          |
| The reference agent steps back from a market for `AGENT_FAN_LAG_SECS` (90 s) after any other wallet's swap, team wallets included. It sizes each swap against current pool depth.                                                                                                                                                                                                                                                                                                                             | `agent/decide.ts` 243–247, 268–284                                                                                      |
| The API's `assertTradable` checks the DB status and `totalLpShares` only. The sponsor never checks a market status.                                                                                                                                                                                                                                                                                                                                                                                           | `packages/api/src/services.ts` 57–63; `packages/api/src/sponsor/validate.ts` 96–111                                     |
| The web already has "clutch time" (`lib/chrono/clutch.ts`: Q4 ≤ 2:00 or OT, price 10–90%, the face dims). That is a display rule, and it keeps the word "Clutch" on screen.                                                                                                                                                                                                                                                                                                                                   | `apps/web/lib/chrono/clutch.ts`                                                                                         |
| Followed teams live only in `localStorage` (`horagon.follows.v1`, `lib/follows.ts`); codes match `/^[A-Z]{2,5}$/`, at most 30. First-load files import "no SDK entry with a value, only types" (`lib/me.ts`).                                                                                                                                                                                                                                                                                                 | `lib/follows.ts`, `lib/me.ts`                                                                                           |
| `/` must not load zod and is gated at 200,000 B; `/game/[id]` must not load zod, lightweight-charts or CrownPanel.                                                                                                                                                                                                                                                                                                                                                                                            | `apps/web/scripts/lib/budget.mjs`                                                                                       |
| `@horagon/sdk` has a root entry and a `./math` subpath only; `CLUTCH_DEFAULTS` from the root would pull zod.                                                                                                                                                                                                                                                                                                                                                                                                  | `packages/sdk/package.json` `exports`                                                                                   |
| App icons are served at `/icons/icon-192.png` (`iconPath(192)`).                                                                                                                                                                                                                                                                                                                                                                                                                                              | `apps/web/lib/icons.ts`, `app/icons/[file]/route.tsx`                                                                   |
| Pages get a nonce CSP from `proxy.ts`; `script-src` uses `'strict-dynamic'`, and there is no `worker-src`. The API's global CORS answers `origin: '*'` for GET only; JSON bodies go through `body()` (`required: true`), which answers 415 to other content types.                                                                                                                                                                                                                                            | `apps/web/lib/csp.ts`, `proxy.ts`, `packages/api/src/app.ts` 93, 116                                                    |
| The scorebug shows the away team first, then the home team.                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `components/chrono/scorebug.tsx`                                                                                        |

### 2.1 Measured on a local chain (section 16 step 2)

Six runs of `apps/keeper/scripts/clutch-surfpool.ts` on 2026-12-02, each on a fresh
solana-test-validator (pm-AMM and Metaplex cloned from devnet, `horagon.so` sha256 `4e7ee249…`)
forked by Surfpool 1.7.0, every key a throwaway. The driver calls the shipped keeper code
(`depositReserve`, `Keeper.halt`'s bundle and split, `ClutchService.read`/`watch` on the real
runner, `withdrawReserve`, `collectReserve`) on an in-memory DB with the real migrations. The
records are in `spikes/results/clutch-surfpool-2026-12-02T*.json`: runs 1-4 (07-10 to 07-36) are
the first build, at 400,000 CU and with raised overrides; runs 5 and 6 (08-08, 08-24) are this
build, at the shipped 1,400,000 CU, and add the band, idle, regular-seed, split-at-0.02,
outside-halt-at-0.98, past-`end_ts` and collector cases.

Compute units consumed (confirmed transaction meta; limit 1,400,000 CU and 1,232 bytes):

| Transaction                                                          | YES price            | CU consumed                 | Size  |
| -------------------------------------------------------------------- | -------------------- | --------------------------- | ----- |
| Deposit [compute x2, ATA x3, guard swap, `deposit_liquidity`]        | 0.50                 | 1,049k–1,086k               | 765 B |
| same                                                                 | 0.45 / 0.55          | 1,226k–1,232k               | 765 B |
| same                                                                 | 0.40 / 0.60          | 1,246k–1,273k               | 765 B |
| same                                                                 | 0.35 / 0.65          | 1,290k–1,315k               | 765 B |
| same                                                                 | 0.30 / 0.70          | 1,347k–1,388k               | 765 B |
| same                                                                 | 0.10 / 0.90          | out of compute at 1,400,000 | 765 B |
| same, at the first build's 400,000                                   | any                  | out of compute in the swap  | 765 B |
| Halt bundle [`withdraw_liquidity`, ATA x2, `halt`]                   | 0.50                 | 426k–435k                   | 844 B |
| same                                                                 | 0.02 / 0.98          | 634k–665k                   | 844 B |
| same, H3 with a guardian payer and the attestor (size only)          | any                  | not measured                | 940 B |
| Plain halt [ATA x2, `halt`]                                          | 0.50 / 0.02 and 0.98 | 394k–413k / 615k–638k       | 712 B |
| Standalone withdraw [ATA x2, `withdraw_liquidity`]                   | 0.50                 | 339k–356k                   | 596 B |
| same                                                                 | 0.45 / 0.55          | 396k–399k                   | 596 B |
| same                                                                 | 0.40 / 0.60          | 410k–412k                   | 596 B |
| same                                                                 | 0.35 / 0.65          | 427k–428k                   | 596 B |
| same                                                                 | 0.30                 | 439k–448k                   | 596 B |
| same                                                                 | 0.02 / 0.98          | 563k–575k                   | 596 B |
| same, past `end_ts` before `finalize`                                | 0.02 to 0.50         | 37k–45k                     | 596 B |
| `redeem_pair` [ATA, `redeem_pair`] (limit 200,000)                   | any                  | 22k–25k                     | 611 B |
| Collect `residuals` [ATA x3, `claim_lp_residuals`, `claim_winnings`] | resolved             | 51k–60k                     | 682 B |
| Collect `winnings` [ATA x3, `claim_winnings`]                        | resolved             | 31k–43k                     | 631 B |

How the compute is spent:

- The first pm-AMM instruction of a transaction pays the pool's time update: at 0.5 the guard swap
  uses 464k–482k and the deposit after it 545k–564k, while the deposit alone (simulated) uses
  827k–864k. At 0.40 the swap uses 552k–570k and the deposit 661k–692k. Past `end_ts` the update
  is cheap, so a withdraw there costs about 28k.
- Idle time does not add to it: on a pool idle 600 s the standalone withdraw consumed the same
  units as on the fresh pool (to within 10), and the deposit simulated 2% less; 420 s before
  `end_ts`, on pools idle since the start, deposits used 1-2% less than the fresh ones.
- The regular seed (300 mUSDC) costs the same as the featured seed (1,000) to within 1%.
- A split withdraw that lands in the same slot as the halt can skip the update (23k–41k in run
  4); in runs 5 and 6 it did not (339k at 0.5, 563k at 0.02). The budget must not count on it.

Answers and codes:

| Question                                                         | Measured                                                                                                                                                                                      |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guard swap on a pool the Authority emptied (halted)              | 6004 `InsufficientLiquidity` at the swap; nothing lands                                                                                                                                       |
| Guard swap at or after `end_ts`                                  | 6002 `MarketExpired` at the swap; nothing lands                                                                                                                                               |
| `depositReserve` on a halted market, or past the end guard       | `aborted` by the pre-read, no row and no transaction                                                                                                                                          |
| Halt bundle at 0.02, 0.5, 0.98 and 400 s before `end_ts` at 0.02 | lands; worst 665k CU (735k left) and 844 B (388 B left). The bundle stays the default; the split path stays the fallback                                                                      |
| Bundle with stale stored shares (+1)                             | refused in simulation with 6004; the split path ran: plain halt and the runner's withdraw both land, row `withdrawn` path `split`, alert `clutch-halt-split` (0.5 and 0.02)                   |
| Watcher (W2) after an outside halt at 0.02 and 0.98              | withdraw lands at 1,400,000 (563k–568k); a swap on the halted market then fails 6004. At the first build's 400,000 it ran out of compute and a swap on the halted market went through (run 4) |
| Watcher (W2) past `end_ts`, before `finalize`, at 0.02           | lands (38,699 CU)                                                                                                                                                                             |
| `withdraw_liquidity` after `finalize`                            | 6000 `MarketAlreadyResolved` (never 6002); the row is marked `withdraw_refused`                                                                                                               |
| Does `withdraw_liquidity(all)` pay `excess_yes/no`?              | yes: with 732,677,162 NO of excess pending it paid NO 999,999,982 (pool share about 264.6M) and the market's unclaimed excess went to 0. `claim_lp_residuals` pays it too                     |
| `claim_lp_residuals` after a full withdraw                       | 3012 `AccountNotInitialized` (the closed `lp_position`)                                                                                                                                       |
| `claim_lp_residuals` with nothing pending                        | 6011 `NoResidualsToClaim` (with the YES and NO ATAs present; without them 3012 on `user_yes`)                                                                                                 |
| `claim_lp_residuals` on shares kept through `finalize`           | pays everything the shares were worth (F2: 999,999,982 back of 1,000,000,000 deposited)                                                                                                       |
| `claim_winnings` with no YES or NO                               | 6006 `InsufficientBalance` (not a no-op)                                                                                                                                                      |
| `collected_usdc` as `collect.ts` computes it                     | equals the redeem and collect transactions' meta on every row; the attestor's final balance reconciles with start − deposits + collected                                                      |

`spent_usdc` is 1,001,000,000 on every deposit (1,000 deposit + 1 guard). A reserve pulled out at
0.02 or 0.98 on the losing side got 2.7-5.8% of it back (B, C, L, R, S, Y); near 0.5 about all
of it; on the winning side far more (O: 5,035 mUSDC, after a trader had bought YES to 0.98 and NO
won).

Limits of these figures:

- They come from Surfpool's SVM. Devnet's own halt figures (section 2) run 4-20% higher than the
  local plain halt. The cause is not known (the devnet halts' prices were not
  recorded). The bundle and the withdraws keep a wide margin even at +20% (665k becomes 800k). The
  deposit does not: at 0.40/0.60 it uses 91% of the maximum. The devnet simulation below found
  the deposit about as heavy as here, not heavier. A deposit that runs out of compute is caught
  by the sender's simulation and never sent (row `failed`, alert `clutch-failed`); nothing is
  lost, but the reserve is not added.
- A refusal (`ProgramFailure`) is caught by `TxSender`'s simulation and never sent, so it costs no
  fee. The failed signatures in the records were landed by the driver afterwards with
  `skipPreflight`, only to read their code and compute units from a confirmed transaction.
- No pool with an outside LP was measured: there the guard swap passes on a halted market and
  the `late` withdraw (now at 1,400,000) takes the reserve out.

**Devnet, simulation only (2026-12-02, 09:27-10:41 UTC).** `apps/keeper/scripts/clutch-devnet-sim.ts`
(commit 76a0e19) builds the shipped deposit transaction (the sender's 1,400,000 CU limit and
10,000 micro-lamport price, then `depositInstructions` with 1,000 mUSDC and the 1 mUSDC guard,
765 B) and runs `simulateTransaction` (`sigVerify` false, `replaceRecentBlockhash` true) against
the public devnet RPC. Nothing was signed or sent. The payer is the attestor's public key, which
held about 122.8k mUSDC, so every row is a real compute figure, never a funds failure. No NBA
market was open, so the pools are two Practice markets on the same pm-AMM program (300 mUSDC
seed, at most 2,222 s to `end_ts`): 50 reads at 26 distinct prices from 0.06 to 0.66.

| Practice pool, time to `end_ts` | YES price              | Swap + deposit (pm-AMM)   | CU consumed (simulated)     |
| ------------------------------- | ---------------------- | ------------------------- | --------------------------- |
| B, 2,222–1,710 s (9 reads)      | 0.5373                 | 528k + 623k               | 1,183.0k–1,184.1k           |
| B, 1,645 s                      | 0.4578                 | 529k + 623k               | 1,185.0k                    |
| A, 1,371 s                      | 0.4718                 | 528k + 623k               | 1,185.7k                    |
| A, 595 s                        | 0.5269                 | 513k + 610k               | 1,158.2k                    |
| A, 400 s / 270 s                | 0.5156 / 0.5086        | 502k + 585k / 501k + 563k | 1,121.5k / 1,097.8k         |
| A, 1,566 s                      | 0.4491                 | 542k + 651k               | 1,226.8k                    |
| A, 2,212 s (10 reads)           | 0.5803                 | 556k + 653k               | 1,242.6k–1,243.2k           |
| A, 1,307 s / 1,501 s            | 0.4234 / 0.4174        | 543k + 653k / 555k + 676k | 1,230.5k / 1,264.9k         |
| B, 1,582 s                      | 0.4056                 | 556k + 673k               | 1,261.5k                    |
| A, 529 s                        | 0.6136                 | 545k + 664k               | 1,243.7k                    |
| A, 1,243 s / B, 1,517 s         | 0.3696 / 0.3555        | 569k + 703k / 571k + 702k | 1,306.7k / 1,306.2k         |
| A, 206 s                        | 0.6602                 | 549k + 678k               | 1,262.2k                    |
| A, 1,179 s / B, 1,453 s         | 0.2652 / 0.2679        | 600k + 757k / 600k + 754k | 1,391.5k / 1,386.9k         |
| A, 725 s                        | 0.2539                 | 587k + 744k               | 1,365.1k                    |
| A, 1,114 s                      | 0.2072                 | 628k + 738k and more      | out of compute at 1,400,000 |
| A and B, 1,389–790 s (12 reads) | 0.17, 0.13, 0.09, 0.06 | guard alone 654k–677k     | out of compute at 1,400,000 |

(A is `practice-401910015p1d`, market `27J7aUzMSbyLvrso63hC4t2WNEmuRrpfe1ckHG2LVRG9`; B is
`practice-401910011p1e`, market `3uB1hSQfYL4VDjRk4YZEB2pCbrSxBsLSxTnqtPfDAR6u`.)

What the devnet rows show:

- **Devnet is not heavier for the deposit.** Against the Surfpool figure at the same distance
  from 0.5 (interpolated), the early-market reads give a ratio of 0.988 to 1.03 (median about
  0.996), and the late ones (under 760 s to `end_ts`) 0.96 to 1.00. The per-instruction split
  matches too. The 4-20% gap of the devnet halts does not show here.
- **The cost is a set of plateaus, not a line.** 1,184k–1,186k for YES 0.4578–0.4718 and at
  0.5373, then a step of about 40k to 1,227k at 0.4491 (Surfpool's 0.45/0.55 sits on the same
  higher level). It does not depend on the seconds since the last accrual (167-749 s gave the
  same figures).
- **Out of compute from about 0.21 down** on devnet (0.2539 still fit at 1,365k); Surfpool ran out
  at 0.10/0.90.
- **The band.** Inside 0.40–0.60 every devnet read was at most 1,265k, 90% of the 1.4M maximum
  (0.4056 at 1,261.5k, 0.4174 at 1,265k, 0.6136 at 1,244k); 0.3696 used 1,306.7k. Devnet and the
  local chain agree within about 3%, so an NBA pool 3% heavier still fits (about 1,303k at the
  edge). A deposit that would not fit fails in simulation and is never sent: the row ends
  'failed' and pages, and no reserve goes in. A stricter 85% rule (1,190,000) would leave only
  0.47–0.53, which fires only on a nearly tied game; the default band stays 0.40–0.60.
- **Not measured.** An NBA pool (1,000 mUSDC seed, about 40-60 min to `end_ts` at Q4 5:00):
  between 1,300 and 2,222 s to `end_ts` the figures did not move with time, and Surfpool at about
  an hour matched within 1-2%, so an NBA pool is expected within about 3%. That can push the
  0.40–0.60 band edge to about 1,303k, still under 1,400,000. The withdraw,
  the halt bundle and the collect were not simulated on devnet. To check on an NBA market:
  `pnpm --filter @horagon/keeper exec tsx scripts/clutch-devnet-sim.ts watch 100 out.jsonl`.
  Measured since (section 18): on live NBA pools, 209 reads inside 0.40–0.60, 0 errors, at most
  1,295,053 CU, under the 1,303k estimate; then the deposit, both withdraw paths and the collect
  ran for real on devnet.

## 3. The detector

Pure function `clutchFires(input) -> ClutchTrigger | null` in `apps/keeper/src/clutch/detector.ts`
(the keeper lane owns it; `planner.ts` is not changed). It fires for a game when **all** of these
hold at the tick's `now`:

| #   | Condition                                                                                                                                                 | Default         | Config key                     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------ |
| 1   | League is NBA and the market is the winner market (kind 0).                                                                                               | `['NBA']`       | `leagues`                      |
| 2   | Feed `status === 'live'` and the feed read is fresh: `now - feedSeenAt <= 30`.                                                                            | 30 s            | `feedFreshSecs`                |
| 3   | `period >= 4` and `minClock <= clockSecs <= maxClock`. `clockSecs` null or 0 never fires (between periods, the horn).                                     | max 300, min 60 | `maxClockSecs`, `minClockSecs` |
| 4   | `abs(homeScore - awayScore) <= maxMargin`.                                                                                                                | 6               | `maxMargin`                    |
| 5   | The YES price read this tick is inside `[minPrice, maxPrice]` (the deposit's compute, 2.1; at extreme prices most of it becomes entry excess, section 2). | 0.40–0.60       | `minPrice`, `maxPrice`         |
| 6   | The GameMarket read this tick is `open`, the Authority LpPosition read this tick has shares > 0, and the planner planned no halt for this game this tick. |                 |                                |
| 7   | Chain time (the `Clock` sysvar read this tick) `<= endTs - endGuardSecs`.                                                                                 | 180 s           | `endGuardSecs`                 |
| 8   | No `clutch_deposits` row exists for this market, and no job for it is in the runner (once per market, for ever).                                          |                 |                                |
| 9   | `CLUTCH_MODE` is `on` or `dry`, `KEEPER_CLUTCH` parsed, and `FLAG_CLUTCH` reads on this tick (a failed flag read counts as off).                          | `off`           | env                            |

Deviations from the brief, and why:

- The brief says "clock <= 5:00". This spec adds a lower bound of 1:00 (`minClockSecs`): in the
  last game minute the halt can be seconds away, a deposit adds risk and gives almost nothing. A
  keeper that restarts at Q4 0:40 therefore does not fire.
- The price band (condition 5) is new. The first build mirrored `lib/chrono/clutch.ts` (10–90%);
  the local-chain measurements (2.1) narrowed it to 40–60% (the deposit transaction with its
  guard swap needs 1.27M of the 1.4M CU at 0.40/0.60 and does not fit at 0.10/0.90); the devnet
  simulation confirmed 40–60% (at most 1,265k, 90% of the maximum).
  `depositReserve` checks the band again on its own pre-read and before every attempt (4.3), so
  a price that drifts out between the tick and the send stops the deposit.

Configuration: `CLUTCH_MODE=off|dry|on` (default `off`), and `KEEPER_CLUTCH`, a JSON object read
like `KEEPER_TIMINGS` (zod `strictObject`, every field optional) over `CLUTCH_DEFAULTS`:

```ts
// packages/sdk/src/clutch.ts (keeper + API; the web keeps its own copy, pinned by a test, 11.1)
export const CLUTCH_DEFAULTS = {
  amountUsdc: 1_000, // whole mUSDC deposited by the reserve
  guardSwapUsdc: 1, // the guard swap in the deposit transaction (4.2)
  maxClockSecs: 300, // Q4 5:00
  minClockSecs: 60, // never in the last minute
  maxMargin: 6,
  minPrice: 0.4, // the deposit's compute: at most 1,265k of 1.4M CU on devnet (2.1)
  maxPrice: 0.6,
  endGuardSecs: 180, // not within 3 min of end_ts
  feedFreshSecs: 30,
  depthProbeUsdc: 10, // the fixed swap the depth measure quotes
} as const
```

Overrides are for tests and rehearsals. The web copy quotes the defaults (6 points, 5 minutes),
so a production override must keep the copy true. `config.test.ts` checks that an override
outside sane bounds (amount 1 to 10,000; guard 1 to 5; margin 0 to 20; clocks 0 to 720; prices
0 to 1 with min < max) is refused.

**Failure isolation.** A `KEEPER_CLUTCH` that does not parse, or a VAPID config that does not
load, logs once, sends alert `clutch-config` and disables **only** detection and push (the mode
is treated as `off`). The watcher (section 6) is always built and always runs.

`dry` mode records the row (state `skipped`, `skip_reason 'dry-run'`), logs and sends the pushes
with the no-deposit text. It never sends a transaction. **Dry is not silent**: real followers get
real notifications.

## 4. The reserve deposit

### 4.1 Who and from where

- The LP is the **attestor key** the keeper already holds (`cfg.attestor`). There is no new key.
  `lp_wallet` is stored on each row.
- The money comes from the attestor's mUSDC ATA, the same wallet `treasuryTick` fills hourly from
  the faucet. Seeds keep priority: the reserve may only use what is above the treasury's next
  top-up need (`treasury.ts` exports `topUpNeed(deps)` = `max(0, topUpTarget(next 36 h seeds) -
  treasury balance)`, a refactor with no behaviour change).
- No faucet claim on demand: the faucet is limited to one claim per wallet per hour.

### 4.2 Off the tick: `ClutchRunner`

The tick never awaits a reserve transaction. `detect` (the last step of a tick) hands each firing
game to `ClutchRunner` (`apps/keeper/src/clutch/runner.ts`), an in-process queue with an
in-flight map `market -> 'deposit' | 'withdraw' | 'collect'`. Deposits and collects run one at a
time; withdraws start at once and never wait behind a deposit. The map is the **in-flight
marker** that H1, the watcher and the detector read (condition 8). Every runner send uses
`clutchSender`, a second `TxSender` (same connections, attestor as payer, `maxAttempts: 3`,
`priorityMicroLamports: priority.normal` for deposits and collects, `priority.halt` for
withdraws).

### 4.3 Order of steps (`apps/keeper/src/clutch/reserve.ts` `depositReserve`)

1. **Pre-read.** One `getMultipleAccountsInfo` at `confirmed` of: GameMarket, Authority
   LpPosition, pm-AMM `Market`, `SYSVAR_CLOCK`, attestor mUSDC ATA, treasury mUSDC ATA, attestor
   SOL. This is `precheck` (step 4) plus the balances. Abort with no row when the market is not
   open, the Authority LpPosition is absent or has no shares, `total_lp_shares == 0`, the market
   is resolved, the YES price at chain time is outside `[minPrice, maxPrice]`, chain time >
   `end_ts - endGuardSecs`, or the feed is no longer fresh. A read that
   fails also aborts with no row; the detector asks again next tick.
2. **Balances.** If attestor mUSDC − `topUpNeed` is under `amount + guard`, or SOL is under
   `KEEPER_MIN_LAMPORTS`, insert the row as `skipped` (`skip_reason 'balance'` or `'sol'`), log
   `clutch skipped`, send alert `clutch-skipped:<gameId>`, and push with the no-deposit text.
3. **Reserve the row.** `INSERT ... ON CONFLICT (market) DO NOTHING RETURNING market` with state
   `pending`, the trigger (period, clock, score), `amount`, the depth-before pool snapshot's slot
   and `sent_at = now()`. No row returned means another tick or process got there first: stop.
   The row is written **before** any send.
4. **Send** on `clutchSender`. Instructions, in order:
   - compute budget (2);
   - `createAssociatedTokenAccountIdempotent` for the attestor's mUSDC, YES and NO ATAs (the YES
     and NO ATAs exist from here on, so no halt bundle needs to create them);
   - **guard swap:** `buildSwapIx({ user: attestor, direction, amountIn: guard (1 mUSDC), minOut })`,
     buying the side whose price is ≤ 0.5, with `minOut` from `quoteSwap` less 5%. On an empty
     pool it fails 6004 and after `end_ts` 6002, so the whole transaction reverts. This closes
     the "deposit lands after a halt and re-bootstraps the pool at 50/50" case atomically
     (section 6.4);
   - `buildDepositLiquidityIx({ signer: attestor, market, collateralMint, amount })` (8.2).

   Compute 1,400,000 CU (`DEPOSIT_COMPUTE_UNITS = HEAVY_IX_COMPUTE_UNITS`, the per-transaction
   maximum). Measured (2.1): 1,049k–1,086k at 0.5 and 1,226k–1,273k at 0.40–0.60 locally, at
   most 1,265k inside the 0.40–0.60 band in the devnet simulation,
   1,347k–1,388k at 0.30/0.70, out of compute at 0.10/0.90; the first build's 400,000 ran out
   inside the guard swap at every price. 765 bytes. The guard codes are as designed: 6004 on an
   emptied pool and 6002 after `end_ts`, both from the swap.

   New `SendSpec` hooks in `executor.ts` (no behaviour change when absent):
   - `precheck?: () => Promise<true | string>`: run before **every** attempt and every rebuild.
     It redoes the step 1 read (fresh, not the tick's) plus the balance. A string aborts with
     `PreconditionFailed(reason)` before signing. Earlier attempts are still resolved first
     (`alreadyLanded` runs before `precheck` on attempt > 1).
   - `onAttempt?: (signature, lastValidBlockHeight) => Promise<void>`: awaited after signing and
     before `sendRawTransaction`. It appends the signature to `attempt_sigs` and raises
     `last_valid_height`. A throw aborts the attempt unsent.
   - `SendResult` gains `slot?: number` from the confirmation context.

   `isDone`: the attestor's LpPosition `["lp", market, attestor]` exists with `shares > 0`.
5. **Right after confirmation.** Re-read GameMarket, Authority LpPosition and the attestor
   LpPosition with `minContextSlot = deposit_slot`. If the GameMarket is not open or the Authority
   LpPosition is absent, start a withdraw at once (path `late`) and send alert
   `clutch-late-deposit:<gameId>`. Otherwise set state `active`, `deposit_sig`, `deposit_slot`,
   `lp_seen_slot`, `deposited_at`, `shares` (decimal string of the raw u128) and `spent_usdc`
   (the attestor mUSDC ATA's pre − post balance in the transaction meta: deposit + guard). Log
   ops `clutch-deposit`, send alert `clutch:<gameId>`, then enqueue the push with the deposit
   text.
6. **Depth.** From the pre-read pool (`before`) and an after-read of the `Market` at
   `minContextSlot = deposit_slot`, both measured at the same `t1` (8.3):
   - `impact_before_bps = depthOf(before, t1)`;
   - `impact_after_bps = depthOf(after, t1)` (measured on chain);
   - `impact_after_sim_bps = depthOf(simulateLpDeposit(before, amount), t1)` (same price);
   - `depth_clean` = the after-read's `total_lp_shares` equals before + the reserve's shares and
     its price differs from `before` by no more than the guard swap's quoted move + 0.1 pt.

   The page shows the measured pair when clean, and otherwise the simulated pair with the note
   "other trades landed between the reads". A failed after-read leaves the depth null ("not
   measured").
7. **Signature recovery** (only after `alreadyDone`): `getSignatureStatuses(attempt_sigs,
   { searchTransactionHistory: true })`, taking the one confirmed with `err === null`. If none is
   found, `getSignaturesForAddress(lpPositionPda, { limit: 50 })`, filtered to `err === null`,
   and the transaction whose decoded instructions include `deposit_liquidity` by the attestor.

### 4.4 Failure handling

- `PreconditionFailed` with no attempt sent: state `failed`, `error 'precondition: <reason>'`.
  With attempts sent and unresolved, the row stays `pending` (W1b decides).
- `ProgramFailure` 6004 or 6002 from the guard swap: state `failed`, `error 'guard: trading had
  stopped'`; logged, no page (the guard did its job). Any other `ProgramFailure`: `failed` with
  `error` = `errorSummary(err).message` (redacted), alert `clutch-failed:<gameId>`. Never retried:
  once per market.
- `UnresolvedAttempt`, or "gave up after N attempts": the row stays `pending`, with every attempt's
  signature and the highest `last_valid_height` on it. The watcher (W1b) decides by signature
  status and block height, never by elapsed time.
- In every non-deposit outcome the push goes out with the no-deposit text. A push never claims a
  deposit that is not confirmed.
- Every row, whatever its state, stays watched until it is settled (section 6).

### 4.5 Idempotency across restarts

The primary key `clutch_deposits.market` and the insert-before-send make a second deposit
impossible: any row, in any state, stops the detector. A `pending` row left by a crash is settled
by the watcher from chain state, never by sending again.

## 5. Halt paths: the reserve leaves with the halt

**Invariant.** Once a market is halted, no liquidity that lets trading continue may remain. So
every keeper halt path withdraws the reserve's shares **in the same transaction as, and before,**
the Horagon `halt` instruction whenever the reserve may hold shares, and every other case is
caught by the watcher on the next tick and by a watchdog check that does not depend on the
keeper. Section 6.4 states the one remaining window.

### 5.1 The shared builder

`apps/keeper/src/clutch/halt-bundle.ts`:

```ts
export interface ReserveShares {
  lp: PublicKey
  shares: bigint /* raw u128 */
}

/** [withdraw_liquidity(all reserve shares), then program.ix.halt(...)]. */
export function haltInstructions(p: {
  program: HoragonProgram
  signer: PublicKey // attestor or guardian
  payer: PublicKey
  marketId: bigint
  reserve: ReserveShares | null
}): TransactionInstruction[]

export type ReserveRead =
  | { kind: 'present'; shares: bigint; slot: number }
  | { kind: 'absent'; slot: number } // null at this context slot
/** Reads ["lp", market, lp] at `confirmed`, with its context slot. Throws on an RPC failure. */
export async function readReserve(
  conn: Connection,
  market: PublicKey,
  lp: PublicKey,
  minContextSlot?: number,
): Promise<ReserveRead>

/** Absent and proven: read at a slot >= the row's lp_seen_slot, or a successful withdraw/claim signature for the PDA. */
export function absenceConfirmed(read: ReserveRead, row: ClutchRow | null): boolean
```

Order inside the transaction: compute budget (2), `withdraw_liquidity` signed by the reserve LP
(its YES and NO ATAs already exist, 4.3 step 4), then the Authority's YES and NO ATAs and `halt`,
exactly as `program.ix.halt` returns them. Size: 844 of 1,232 bytes with no lookup table (940
for H3, where the guardian pays and the attestor signs too). Compute: 1,400,000
(`HEAVY_IX_COMPUTE_UNITS`, the per-transaction maximum). Measured (2.1): 426k–435k CU at 0.5 and
634k–665k at 0.02/0.98, also 400 s before `end_ts`, so halt + withdraw fits with at least 735k CU
and 292 bytes to spare. The bundle stays the default; the split path (5.4) stays the fallback.

### 5.2 How H1 decides to bundle: from the chain

`readChain` adds, for **every** NBA kind-0 market it reads, the attestor LpPosition PDA and the
`Clock` sysvar to its batch, so bundling never depends on the DB. For a market to halt,
`Keeper.halt` decides:

1. A fresh `readReserve` (a row exists, or a deposit job is in flight) or the tick's batch read.
2. `present` with shares > 0: bundle those shares.
3. `absent`: bundle the row's stored `shares` when the row is `active` (or `pending` with a
   confirmed attempt) and absence is **not** confirmed. Otherwise no bundle.
4. Read failed: bundle the stored shares of an `active` row; with no such row, halt plain and send
   alert `clutch-unread:<gameId>`.
5. Chain time ≥ `end_ts`: never bundle (swaps fail 6002); the watcher withdraws.

A bundle with stale stored shares fails and takes the split path (5.4), whose plain halt goes out
at once. Measured: shares + 1 is refused in simulation with pm-AMM 6004 `InsufficientLiquidity`
(the same code as the emptied-pool guard), so nothing lands; a closed LpPosition gives 3012.

### 5.3 Every halt path (file:function)

| #   | Path                                                                                                                                | Signer                                          | What changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | `apps/keeper/src/tick.ts` `Keeper.halt`: every planner rule (`final-before-end`, `horn`, `postponed`, `not-started`, `feed-silent`) | attestor                                        | Decide per 5.2. Bundle `isDone`: GameMarket not `open` **and** `absenceConfirmed` for the reserve. On a confirmed bundle signature, set the row `withdrawn` (`withdraw_sig` = the halt signature, `withdraw_path 'halt'`); an `alreadyDone` result marks nothing, and the watcher settles the row from a confirmed read.                                                                                                                                                                                                                                                                      |
| H2  | `apps/keeper/src/practice/round.ts` `practiceKeeper`, through the same `Keeper.halt`                                                | attestor                                        | Nothing: PRACTICE games never get a row and the Practice keeper has no `ClutchService`. A test pins this.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| H3  | `apps/keeper/src/ops/cli.ts` `halt` (`horagon-ops halt <gameId>`)                                                                   | guardian (`.keys/guardian.json` or `--keypair`) | `readReserve` for the attestor (`row.lpWallet`, or the configured attestor public key without a row). With shares > 0: if `ATTESTOR_KEYPAIR` loads and matches, send `haltInstructions` with `signers: [attestor]` (the guardian pays and signs the halt; the attestor signs the withdraw) and mark the row `withdrawn` (`withdraw_path 'cli'`) when the DB is reachable. Otherwise print `Team liquidity is still in <gameId>. Withdraw it now: horagon-ops clutch-withdraw <gameId> (needs ATTESTOR_KEYPAIR).`, halt without it, and log ops `clutch-unbundled`. The halt is never refused. |
| H4  | Any halt from outside this repo (a guardian key on another machine, a hand-built transaction)                                       | guardian                                        | Cannot be bundled. The watcher withdraws on the next tick (W2); the watchdog check (6.5) pages if it does not.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| —   | `tests/integration/program.test.ts`                                                                                                 | test keys                                       | Test only; not a production path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

New ops command: `horagon-ops clutch-withdraw <gameId> [--market <pubkey>]`. It needs
`ATTESTOR_KEYPAIR`, reads the attestor LpPosition, and sends `withdraw_liquidity(all shares)`
(with idempotent YES/NO ATAs) at `priority.halt`. It is idempotent: with no shares it prints
"No team liquidity left in <gameId>." and exits 0. It updates the row (`withdraw_path 'ops'`)
when the DB is reachable, and works without it.

`watchdog.ts`, the agent and the API never halt (grep `ix.halt(`).

### 5.4 A halt is never blocked by the reserve (the split path)

If the bundled transaction fails with any `ProgramFailure` (including Horagon `BadStatus`, 3012,
a shares error, or the compute limit; a simulation failure on attempt 1 counts), `Keeper.halt`:

1. starts the standalone reserve withdraw on the runner **at once** (not awaited; a withdraw
   while the market is still Open is harmless, because the Authority still provides liquidity);
2. unless the failure is `BadStatus` (someone else halted already), sends the plain
   `program.ix.halt(...)` at the same time, on the main sender (today's behaviour);
3. sends alert `clutch-halt-split:<gameId>`; the withdraw path is `split`.

If the withdraw fails too, the watcher retries it every tick and alert `clutch-stuck:<gameId>`
repeats until it lands.

Every standalone withdraw (split, W2, horn, `late`, `horagon-ops clutch-withdraw`) runs at
`WITHDRAW_COMPUTE_UNITS = 1,400,000`. The first build's 400,000 ran out away from 0.5: after an
outside halt at 0.02 the reserve stayed as the only LP and a swap on the halted market went
through (2.1). Measured now: 339k–356k at 0.5 and 563k–575k at 0.02/0.98, whether the split
withdraw lands before or after the plain halt (the two are not ordered).

The limit is not lowered to the measurement plus a margin. The priority fee is charged on the
requested limit, but it is small: at the halt priority (200,000 micro-lamports per CU) 1,400,000
CU costs 280,000 lamports (0.00028 SOL), and at the sender's 2,000,000 cap 0.0028 SOL per landed
attempt, against the 0.2 SOL the deposit's SOL gate keeps. The spare compute is worth more than
that fee: a withdraw that runs out leaves the reserve in a halted pool.

## 6. The watcher, the runner jobs and the collector

`apps/keeper/src/clutch/watcher.ts`, `ClutchService.watch(states, chain, now, haltedIds)`. It runs
**every tick, whatever `CLUTCH_MODE`, `KEEPER_CLUTCH` and `FLAG_CLUTCH` say**, right after the
halt actions. It awaits only DB updates and status reads; every send it decides goes to the
runner. It loads every row with `settled_at is null` (partial index), and uses the tick's batch
(GameMarket, Authority and attestor LpPositions, pm-AMM `Market`, `Clock`), plus one
`getMultipleAccountsInfo` for rows whose market the tick did not read. A market in this tick's
`haltedIds` counts as not open.

### 6.1 Cases

| Case | Seen                                                                                                                                                                | Action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1   | row `pending`; LpPosition has shares, or an attempt signature is confirmed with `err === null`                                                                      | Set `active` with `shares`, `deposit_sig`, `deposit_slot`, `lp_seen_slot`.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| W1b  | row `pending`, not in flight; `getSignatureStatuses(attempt_sigs)` all null on two reads ≥ 2 s apart, and `getBlockHeight('confirmed') > last_valid_height` on both | Set `failed` (`error 'deposit never landed'`). A `pending` row with no attempt signature and no job in flight is `failed` (`'never sent'`).                                                                                                                                                                                                                                                                                                                                                             |
| W2   | any unsettled row (every state), attestor LpPosition shares > 0, and **any** of: GameMarket not `open`; the Authority LpPosition absent; chain time ≥ `end_ts`      | Runner withdraw `[withdraw_liquidity(shares)]` at `priority.halt`, `isDone` = `absenceConfirmed`. On a confirmed signature: `withdrawn`, `withdraw_path 'watcher'` (or `late` when the deposit landed after the halt). Alert `clutch-withdrawn-late:<gameId>` when the market had halted. After `finalize` (6000) or at or after `end_ts` (a program error, never a compute failure), a refusal sets `withdraw_refused = true` and is not retried: trading is closed on chain anyway, and 6.2 collects. |
| W5   | row `active`, latest feed frame `period >= 4`, `clockSecs === 0`, margin ≠ 0 (the horn, no overtime coming)                                                         | Runner withdraw as W2, path `horn`, on the **first** horn frame, without waiting for `HORN_HOLD_SECS`. The market is still Open, so this is harmless, and it removes the reserve before the horn-to-halt gap that a faster-than-ESPN trader could use. Most Final halts then need no bundle.                                                                                                                                                                                                            |
| W3   | row `active`, LpPosition `absent`                                                                                                                                   | If `absenceConfirmed`: set `withdrawn`, with `withdraw_sig` from `getSignaturesForAddress(lpPositionPda, { limit: 50 })` filtered to `err === null` and decoded as `withdraw_liquidity`. Otherwise re-read next tick.                                                                                                                                                                                                                                                                                   |
| W4   | row `active`, GameMarket `open`, Authority present, before `end_ts`, before the horn                                                                                | Nothing: the reserve is doing its job.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| W6   | row `withdrawn`, `failed` or `skipped`, attestor LpPosition absent and confirmed, chain time ≥ `end_ts`                                                             | `failed`/`skipped`: set `settled_at`. `withdrawn`: hand to the collector (6.2).                                                                                                                                                                                                                                                                                                                                                                                                                         |

`withdrawn` is only ever written from a confirmed signature or a confirmed absence read. A read
that fails skips the watcher for this tick, and 12 failed ticks in a row page
`clutch-watch-failing` through the existing `FailureStreak`.

### 6.2 What the reserve collects, and when (runner, `collect.ts`)

1. **At withdraw** (bundle, W2, W5, split or ops), the reserve receives YES and NO tokens: its
   share of the pool, its residuals and its entry excess (`excess_yes/no`, measured in 2.1). The
   collector still reads balances rather than predicting them.
2. **Redeem**, any time after a withdraw: `redeem_pair(min(yes, no))` (`redeem_sig`).
3. **After `finalize`** (pm-AMM `market.resolved`), one transaction at a time, the second only
   when the first is refused with 6011 (1,400,000 CU each; they use 31k–60k):
   - the LpPosition is still there (the withdraw was refused after `finalize`, or no shares
     left): `[ATA idempotent x3, claim_lp_residuals, claim_winnings]`, as Horagon's own `recycle`
     does. Past `end_ts` accrual has released the pool to its LPs, so this pays everything the
     shares were worth (measured: 999,999,982 back of 1,000,000,000). No withdraw is tried:
     after `finalize` it always fails 6000 `MarketAlreadyResolved` (measured; the first build
     tried it first);
   - `claim_lp_residuals` fails 6011 `NoResidualsToClaim`, or there is no LpPosition: `[ATA
     idempotent x3, claim_winnings]`;
   - `claim_lp_residuals` fails 6011 and the wallet holds no YES and no NO, or there is no
     LpPosition and no YES or NO: there is nothing left to claim (an earlier collect may have
     landed without being recorded; `claim_winnings` with no tokens fails 6006, measured). The
     collector then lists the newest 50 signatures on the wallet's YES ATA and keeps every
     landed transaction with a top-level `claim_winnings` signed by the wallet on this market
     (every collect carries one, the residuals step too). Their meta's mUSDC is added and the
     newest becomes `collect_sig`; none found settles with 0. A lookup that fails, or a found
     transaction whose meta cannot be read, throws: the row stays `withdrawn` and is retried, so
     a passing RPC error never settles it with the wrong amount. (The first build retried 6000,
     6011, 6006 on every pass and paged for ever, reproduced in run 4.)
   - A collect that lands but whose meta cannot be read is not settled at 0 either: the row stays
     `withdrawn`, and the next pass finds no token left and counts it through the lookup above.

   On success the row becomes `collected` with `collect_sig` and `settled_at`. Any other failure
   leaves the row `withdrawn`; the watcher tries again every 10 min and pages
   `clutch-collect-stuck:<gameId>` after three failures in a row. A refusal is caught in
   simulation, so a retry costs no fee. If the LpPosition cannot be closed, its rent (about 0.002
   SOL) stays locked.
4. `collected_usdc` = the sum of the attestor mUSDC ATA's post − pre balance in the redeem and
   collect transactions' meta, read after they confirm. Nothing is predicted. The page shows
   `spent_usdc` and `collected_usdc` side by side, so the reserve's cost is public.

These jobs run on the runner, one at a time, never inside the tick. Horagon's own `recycle` is
untouched: it handles only Authority accounts, and the reserve's tokens sit in the attestor's ATAs.

### 6.3 Where it runs in a tick

```
tick(): observe -> readChain (+ attestor LpPosition per NBA winner market, + Clock) -> plan
  -> halts (H1, bundled from chain reads)
  -> clutch.watch(states, chain, now, haltedIds)  // W1..W6: DB updates; W2/W5 withdraws start on the runner
  -> drift syncs, finalize, recycle, propose, create, drafts, alerts (unchanged)
  -> clutch.detect(states, chain, now, haltedIds) // detector; deposit jobs start on the runner
  -> clutch.housekeeping(now)                     // at most hourly: collect jobs, push sweep, rate-limit prune
```

`KeeperDeps` gets an optional `clutch?: ClutchService`. `main.ts` always builds it for the main
keeper (a bad clutch or VAPID config disables only detect and push, section 3); the Practice
keeper never gets one. On SIGTERM, `main.ts` gives the runner's in-flight withdraws 10 s and the
push queue 5 s, then stops; anything left is settled from chain state by the next process.

### 6.4 The remaining window, stated plainly

The guard swap (4.3) makes a deposit fail atomically when it would land after a halt has emptied
the pool, or after `end_ts`. The `precheck` stops any new attempt once the market is not open.
What remains:

- **Deposit lands, then a halt lands, before the halt could see it.** If a deposit confirms in the
  slots between a halt's reserve read and that halt landing, the halt goes out without the
  reserve. The runner's post-confirmation read (4.3 step 5) and W2 withdraw it, typically within
  a few seconds; alert `clutch-late-deposit` pages. It needs a halt within the second or two a
  deposit is in flight, at a game clock of 1:00 to 5:00.
- **An outside LP.** If someone else also deposited (paged today as `externalLp`), a halt does not
  empty the pool and the guard swap passes. That pool already trades after a halt today; the
  reserve adds to it until W2 removes it.

Closing these fully needs a program change: a Horagon `deposit_reserve` that CPIs
`deposit_liquidity` only while `Open`. That is a follow-up, not part of this build, because it
needs a deploy.

### 6.5 The watchdog check (independent of the keeper)

`horagon-ops watchdog` (`ops/watchdog.ts`, the existing systemd timer, every 2 min) gains
`clutchInvariant`: one `getProgramAccounts(PM_AMM)` with `dataSize 145` and `memcmp { offset 8,
bytes: attestor }` lists every LpPosition the attestor holds. For each with shares > 0 it reads
that pm-AMM `Market`, the Authority LpPosition `["lp", market, authority]` and the `Clock`. It
pages `clutch-invariant:<market>` when chain time < `end_ts` and the Authority LpPosition is
absent (the market was halted or emptied) or the GameMarket is not open (when the DB maps the
market to its game). It reads only the chain and needs neither the keeper nor the DB. The page
text names the fix: `horagon-ops clutch-withdraw`.

### 6.6 As built by the keeper lane (deviations and additions)

- **The tick's reserve read is its own batch.** `ClutchService.read` runs one
  `getMultipleAccountsInfoAndContext` (the Clock, then per NBA winner market the attestor
  LpPosition, the Authority LpPosition and the pm-AMM Market) right after `readChain`, instead of
  adding those keys inside `readChain`. `readChain` and the Practice keeper stay byte-identical,
  and the batch carries its own context slot for `absenceConfirmed`. A failed batch only means
  `bundleDecision` gets `read: null` (stored shares of an `active` row, else the plain halt with
  `clutch-unread`).
- **The watcher reads rows the tick does not list.** Rows of games outside the tick's states (or
  whose market the batch did not read) get one extra batch with their GameMarkets, so W2 runs for
  every unsettled row.
- **Collect runs from the watcher**, at most once every 10 min per market (chain time), not from
  `housekeeping`; `housekeeping` keeps the hourly push sweep and the rate-limit prune.
- **A withdraw refused "after end_ts"** (`withdraw_refused`, never retried by W2) needs chain
  evidence: pm-AMM `MarketAlreadyResolved` (6000, the code a withdraw gets after `finalize`,
  measured), `MarketExpired` (6002), or another program error with a fresh Clock read at or past
  `end_ts`. A runtime failure (the compute limit) is never a refusal: it rethrows and pages. The
  keeper's wall clock is not used (devnet's Clock can lag it); any other failure rethrows, pages
  `clutch-stuck` and W2 retries on the next tick. (Review fix: the first build accepted any
  program failure once the wall clock passed `end_ts`. Section 16 fix: withdraw_liquidity never
  returns 6002, and before `finalize` it succeeds past `end_ts`, so the 6000 branch is the real
  one, and the Clock fallback no longer hides a compute failure.)
- **The watcher never stops at one row.** The extra batch and every row run in their own
  `try`; the pass goes on to the next row and the first failure is rethrown at the end, so the
  `clutch-watch-failing` streak still counts the tick.
- **No push once trading has stopped.** The push text promises the market is open until the
  final, so none is sent when the deposit's precheck finds the market not open, the Authority
  LpPosition absent, the pool empty or resolved, or `end_ts` within the guard; when the guard swap
  is refused (6004, 6002); or on the `late` path. A stale feed, a short balance or an unresolved
  send still push the no-deposit text.
- **`KEEPER_CLUTCH` cannot override `maxMargin`, `maxClockSecs` or `depthProbeUsdc`.** The API's
  rule line, the web's ping copy and the game page's probe size read `CLUTCH_DEFAULTS`, so an
  override would make the public words wrong; any of the three refuses the whole value
  (detection off, `clutch-config`).
- **W1b's 2 s** between the two clean dead reads is measured on the keeper's wall clock (ms).
- **`horagon-ops`:** `halt` (H3) is `clutch/ops.ts` `cliHalt`; a bundle that fails with a
  `ProgramFailure` halts plain at once and prints the `clutch-withdraw` line (Horagon `BadStatus`
  is rethrown: the market is already halted). `clutch-withdraw --market <pubkey>` reads the market
  id from the pm-AMM Market account, so it needs no DB. Added: `clutch-check <gameId>`, a dry run
  that prints the detector's first failing condition (from the DB copy of the feed) and the halt's
  bundle decision, and sends nothing; `status` prints the reserve's shares and the row's state
  under each game. `ATTESTOR_PUBKEY` lets `status`, `clutch-check` and the watchdog read the
  reserve without loading the attestor key.
- **The watchdog check** runs after the heartbeat check in the same `horagon-ops watchdog` run, also
  when the DB part throws, and is skipped (with a printed line) when HORAGON_RPC_URL or the
  attestor public key is not configured. Its GameMarket check is chain only: the pm-AMM Market
  account names its market id.
- **Deferred:** the reference agent's fan-lag exemption for the attestor (12) needs a DB query
  that excludes one more wallet (`packages/db`, not this lane); until then the agent steps back
  90 s once per reserve, after the guard swap. The `agent/sim` run with a reserve fixture is not
  done yet. The compute-unit and size measurements are done on a local chain (section 2.1).

## 7. Database: migration 0006

Generated with `pnpm --filter @horagon/db db:generate` (no database needed) after the schema
change, then checked by hand against the SQL below. The tag is `0006_clutch_window`. It is never
run against a real database by a builder: PGlite runs it in tests, and the lead runs production
after the user approves.

```sql
CREATE TABLE "clutch_deposits" (
	"market" text PRIMARY KEY NOT NULL,
	"game_id" text NOT NULL,
	"state" text NOT NULL,
	"skip_reason" text,
	"lp_wallet" text NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"period" smallint NOT NULL,
	"clock_secs" integer NOT NULL,
	"home_score" integer NOT NULL,
	"away_score" integer NOT NULL,
	"amount" bigint NOT NULL,
	"shares" text,
	"sent_at" timestamp with time zone,
	"attempt_sigs" text[] DEFAULT '{}'::text[] NOT NULL,
	"last_valid_height" bigint,
	"deposit_sig" text,
	"deposit_slot" bigint,
	"lp_seen_slot" bigint,
	"deposited_at" timestamp with time zone,
	"spent_usdc" bigint,
	"price_at_deposit" double precision,
	"l_eff_before" double precision,
	"l_eff_after" double precision,
	"impact_before_bps" integer,
	"impact_after_bps" integer,
	"impact_after_sim_bps" integer,
	"depth_clean" boolean,
	"depth_at" timestamp with time zone,
	"withdraw_sig" text,
	"withdraw_path" text,
	"withdrawn_at" timestamp with time zone,
	"withdraw_refused" boolean DEFAULT false NOT NULL,
	"redeem_sig" text,
	"collect_sig" text,
	"collected_usdc" bigint,
	"collected_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"push_targets" integer,
	"push_sent" integer,
	"push_gone" integer,
	"error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clutch_deposits_state_check" CHECK ("state" in ('pending','active','withdrawn','collected','skipped','failed')),
	CONSTRAINT "clutch_deposits_skip_check" CHECK (("state" = 'skipped') = ("skip_reason" is not null)),
	CONSTRAINT "clutch_deposits_skip_reason_check" CHECK ("skip_reason" is null or "skip_reason" in ('balance','sol','dry-run')),
	CONSTRAINT "clutch_deposits_withdraw_path_check" CHECK ("withdraw_path" is null or "withdraw_path" in ('halt','cli','ops','horn','watcher','split','late')),
	CONSTRAINT "clutch_deposits_trigger_check" CHECK ("period" >= 4 and "clock_secs" >= 0 and "amount" >= 0),
	CONSTRAINT "clutch_deposits_shares_check" CHECK ("shares" is null or "shares" ~ '^[0-9]{1,39}$'),
	CONSTRAINT "clutch_deposits_sigs_check" CHECK (cardinality("attempt_sigs") <= 8),
	CONSTRAINT "clutch_deposits_withdrawn_check" CHECK ("state" not in ('withdrawn','collected') or "withdrawn_at" is not null or "withdraw_refused"),
	CONSTRAINT "clutch_deposits_settled_check" CHECK ("settled_at" is null or "state" in ('collected','skipped','failed'))
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" serial PRIMARY KEY NOT NULL,
	"endpoint" text NOT NULL,
	"endpoint_hash" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"teams" text[] NOT NULL,
	"pushed_markets" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_push_at" timestamp with time zone,
	CONSTRAINT "push_subscriptions_endpoint_hash_unique" UNIQUE("endpoint_hash"),
	CONSTRAINT "push_subscriptions_endpoint_check" CHECK (char_length("endpoint") between 20 and 1024 and "endpoint" like 'https://%'),
	CONSTRAINT "push_subscriptions_hash_check" CHECK ("endpoint_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "push_subscriptions_keys_check" CHECK (char_length("p256dh") between 86 and 90 and char_length("auth") between 21 and 26),
	CONSTRAINT "push_subscriptions_teams_check" CHECK (cardinality("teams") between 1 and 30),
	CONSTRAINT "push_subscriptions_pushed_check" CHECK (cardinality("pushed_markets") <= 16)
);
--> statement-breakpoint
ALTER TABLE "clutch_deposits" ADD CONSTRAINT "clutch_deposits_market_markets_pubkey_fk" FOREIGN KEY ("market") REFERENCES "public"."markets"("pubkey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clutch_deposits" ADD CONSTRAINT "clutch_deposits_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clutch_deposits_game_idx" ON "clutch_deposits" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "clutch_deposits_unsettled_idx" ON "clutch_deposits" USING btree ("market") WHERE "clutch_deposits"."settled_at" is null;--> statement-breakpoint
CREATE INDEX "push_subscriptions_teams_idx" ON "push_subscriptions" USING gin ("teams");--> statement-breakpoint
CREATE INDEX "push_subscriptions_touched_idx" ON "push_subscriptions" USING btree (greatest("updated_at", coalesce("last_push_at", "updated_at")));
```

Drizzle (`packages/db/src/schema.ts`, after `flags`) uses the same names. Each new column carries a
JSDoc line: `attemptSigs` (every signed deposit attempt, written before its send), `lastValidHeight`
(the highest `lastValidBlockHeight` among them), `depositSlot` / `lpSeenSlot` (the slot a
confirmed absence read must reach), `spentUsdc` (deposit + guard, from the transaction meta),
`impactAfterSimBps` / `depthClean` (8.3), `settledAt` (no further watching), `withdrawPath`
(`halt | cli | ops | horn | watcher | split | late`). The `pushSubscriptions` table is as in the SQL.

No IP, wallet, user agent or name is stored in `push_subscriptions`. The rate limits use the
existing `rate_limits` bucket keys with the salted IP hash, as the faucet does (section 9), and
the `push:*` keys are pruned after 2 h.

Queries: new file `packages/db/src/clutch.ts`, exported from `index.ts`.

| Function                                                           | SQL shape                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `reserveClutch(db, row): Promise<boolean>`                         | insert ... on conflict (market) do nothing returning market                                                                                                                                                                                                              |
| `getClutch(db, market)` / `clutchForMarkets(db, markets[])`        | by primary key / `market in (...)`                                                                                                                                                                                                                                       |
| `unsettledClutches(db)`                                            | `settled_at is null` (partial index)                                                                                                                                                                                                                                     |
| `updateClutch(db, market, patch)`                                  | sets `updated_at = now()`                                                                                                                                                                                                                                                |
| `appendClutchAttempt(db, market, sig, lastValidHeight)`            | `attempt_sigs = array_append(...)`, `last_valid_height = greatest(...)`, only while `state = 'pending'`                                                                                                                                                                  |
| `upsertPushSubscription(db, s)`                                    | insert ... on conflict (endpoint_hash) do update set p256dh, auth, teams, updated_at                                                                                                                                                                                     |
| `rotatePushSubscription(db, oldHash, oldAuth, s)`                  | in one transaction: delete the old row by hash + auth, upsert the new one keeping `teams` and `pushed_markets`                                                                                                                                                           |
| `updatePushTeams(db, endpointHash, auth, teams): Promise<boolean>` | `where endpoint_hash = $1 and auth = $2`                                                                                                                                                                                                                                 |
| `deletePushSubscription(db, endpointHash, auth): Promise<boolean>` | the same predicate                                                                                                                                                                                                                                                       |
| `countPushSubscriptions(db)`                                       | for the 50,000-row cap                                                                                                                                                                                                                                                   |
| `pushTargetsPage(db, teams[], market, afterId, limit = 500)`       | `teams && $teams and not ($market = any(pushed_markets)) and id > $afterId order by id limit $limit` (keyset pages, no row cap but the table's)                                                                                                                          |
| `claimPush(db, id, market): Promise<boolean>`                      | `update ... set pushed_markets = (array_append(pushed_markets, $m))[greatest(1, cardinality(pushed_markets) - 14):], last_push_at = now() where id = $1 and not ($m = any(pushed_markets)) returning id`. At most once per market per subscription; keeps the 16 newest. |
| `deletePushById(db, id)`                                           | after a 404/410                                                                                                                                                                                                                                                          |
| `sweepPushSubscriptions(db, olderThanDays = 90)`                   | delete rows whose `updated_at` and `last_push_at` are both older                                                                                                                                                                                                         |
| `prunePushRateLimits(db, olderThanSecs = 7200)`                    | delete `rate_limits` rows with key `like 'push:%'` older than 2 h                                                                                                                                                                                                        |

## 8. Shared types and the SDK

### 8.1 Schemas (`packages/sdk/src/schemas.ts`)

```ts
export const TeamCodeSchema = z.string().regex(/^[A-Z]{2,5}$/, 'a team code such as MEM')

/** Push services Horagon will POST to: the keeper never sends to any other host (SSRF). */
export function isPushServiceUrl(raw: string): boolean // https:, no userinfo, no explicit port
//   (or 443), host === 'fcm.googleapis.com' | 'updates.push.services.mozilla.com'
//   | 'web.push.apple.com' | endsWith('.push.apple.com') | endsWith('.notify.windows.com')

export const PushKeysSchema = z.strictObject({
  p256dh: z.string().regex(/^[A-Za-z0-9_-]{86,88}={0,2}$/),
  auth: z.string().regex(/^[A-Za-z0-9_-]{21,24}={0,2}$/),
})
export const PushEndpointSchema = z
  .url()
  .max(1024)
  .refine(isPushServiceUrl, 'not a known push service')
const PushTeamsSchema = z
  .array(TeamCodeSchema)
  .min(1)
  .max(30)
  .transform((t) => [...new Set(t)])

export const PushSubscribeRequestSchema = z.strictObject({
  endpoint: PushEndpointSchema,
  keys: PushKeysSchema,
  teams: PushTeamsSchema,
})
export const PushTeamsRequestSchema = z.strictObject({
  endpoint: PushEndpointSchema,
  auth: PushKeysSchema.shape.auth,
  teams: PushTeamsSchema,
})
export const PushUnsubscribeRequestSchema = z.strictObject({
  endpoint: PushEndpointSchema,
  auth: PushKeysSchema.shape.auth,
})
export const PushRotateRequestSchema = z.strictObject({
  old: PushUnsubscribeRequestSchema,
  endpoint: PushEndpointSchema,
  keys: PushKeysSchema,
})
export const PushKeyResponseSchema = z.object({
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{86,88}$/), // VAPID public key, base64url
})
export const PushStateResponseSchema = z.object({ teams: z.array(TeamCodeSchema) })
export const PushRemovedResponseSchema = z.object({ removed: z.boolean() })

export const ClutchEventSchema = z.object({
  state: z.enum(['active', 'withdrawn', 'collected', 'skipped', 'failed']),
  skipReason: z.enum(['balance', 'sol', 'dry-run']).nullable(),
  /** The trigger: when the detector fired. */
  detectedAt: UnixSecondsSchema,
  period: z.number().int().min(4),
  clockSecs: z.number().int().nonnegative(),
  homeScore: z.number().int(),
  awayScore: z.number().int(),
  amountUsdc: AmountSchema,
  /** Deposit + guard swap, from the transaction meta. */
  spentUsdc: AmountSchema.nullable(),
  lpWallet: PubkeySchema,
  depositSig: SignatureSchema.nullable(),
  depositedAt: UnixSecondsSchema.nullable(),
  /** Measured, never guessed: null when the after-read failed. */
  depth: z
    .object({
      probeUsdc: AmountSchema, // "10"
      impactBeforeBps: z.number().int().nonnegative(),
      impactAfterBps: z.number().int().nonnegative(),
      /** false: other trades landed between the reads; the after figure is then simulated at the same price. */
      clean: z.boolean(),
      measuredAt: UnixSecondsSchema,
    })
    .nullable(),
  withdrawSig: SignatureSchema.nullable(),
  withdrawnAt: UnixSecondsSchema.nullable(),
  withdrawPath: z.enum(['halt', 'cli', 'ops', 'horn', 'watcher', 'split', 'late']).nullable(),
  /** Seconds from the market's halt to the withdraw; null when no halt is known or it came first. */
  withdrawLagSecs: z.number().int().nonnegative().nullable(),
  withdrawRefused: z.boolean(),
  collectSig: SignatureSchema.nullable(),
  collectedUsdc: AmountSchema.nullable(),
})

export const GameDetailSchema = GameSchema.extend({
  rules,
  resolutions,
  activity, // unchanged
  /** The Clutch Window on the winner market; null when none fired; absent on older builds. */
  clutch: ClutchEventSchema.nullable().optional(),
})
```

Mapping rules (`packages/api/src/views.ts` `toClutch`): a `pending` row maps to `null` (nothing is
known yet). Every other state maps as named. `depth` is non-null only when `impact_before_bps`
and `depth_at` are set and, for `clean: false`, `impact_after_sim_bps` is set (it is then used as
`impactAfterBps`). `withdrawLagSecs` comes from the market's halt time already in the detail.
Amounts use `formatAmount`.

### 8.2 pm-AMM LP instructions (`packages/sdk/src/pm-amm/lp.ts`, new)

These are encoded by hand like `ix.ts`, with no Anchor in the bundle. They are exported from
`pm-amm/index.ts`, but the web never imports them.

- `decodeLpPosition(data): { owner, market, shares: bigint, collateralDeposited, excessYes, excessNo }`.
  It checks the discriminator (`sha256("account:LpPosition")[0..8]`, taken from the IDL in a test)
  and a length of at least 145.
- `buildDepositLiquidityIx({ signer, market, collateralMint, amount: bigint })`.
- `buildWithdrawLiquidityIx({ signer, market, collateralMint, shares: bigint })`, with a u128 LE
  argument (new writer; refuses values below 1 or at or above 2^128).
- `buildClaimLpResidualsIx({ signer, market })`: the signer is **not** writable, as in the IDL.
- `lpPositionAddress(market, owner)` is a re-export of `deriveLpPosition`.
- `decodeClockSysvar(data): { slot, unixTimestamp }` (offsets 0 and 32).
- `lpInstructionName(ix): 'deposit_liquidity' | 'withdraw_liquidity' | 'claim_lp_residuals' | null`
  by discriminator, for signature recovery.

`test/pm-amm/lp.test.ts` compares each builder byte for byte with the vendored Anchor builder, as
`ix.test.ts` does.

### 8.3 The depth measure (`packages/sdk/src/math/depth.ts`, new)

```ts
export interface Depth {
  lEff: number
  impactYesBps: number
  impactNoBps: number
  impactBps: number
}
/** Price impact of buying `probeUsdc` of each side at `now`, from on-chain pool state; null when the pool cannot quote. */
export function depthOf(pool: PoolState, now: number, probeRaw = 10_000_000n): Depth | null
/** The pool after a deposit of `amount` at the same price (simulateLpDeposit); null for an empty pool. */
export function withDeposit(pool: PoolState, amount: bigint, now: number): PoolState | null
```

`depthOf` calls `quoteSwap` with `usdcToYes` and `usdcToNo` at `now` (fee included: what a fan
pays), and returns `impactBps = max(yes, no)`. A `HoragonError` (closed, halted, too large)
returns null. Before and after are taken at the same `now` (4.3 step 6), so time decay is not
mistaken for the deposit's effect. `withDeposit` refuses an empty pool rather than modelling a
bootstrap. Tests use a pool from the S1 fixture and check five things:

- the impact after < before;
- the price is unchanged (within 1e-9);
- the impact scales about as `1 / L_eff`;
- the result is null on a halted pool, and `withDeposit` is null on an empty one;
- at p = 0.9 the `L_eff` gain is about 3.3x smaller than at 0.5 (the reason for the price band).

## 9. API

### 9.1 `GET /api/v1/games/{id}`

`app.ts` reads `clutchForMarkets(db, [winner.pubkey])` in the existing `Promise.all`, and
`toGameDetail` gets a `clutch` argument. The `activity` tallies and `moves` are unchanged by the
deposit (the guard swap is an ordinary team-wallet swap, section 12). The rules get one line, only
when a clutch row exists and is not `skipped`/`failed`:

> Team liquidity: when a game is within 6 points with 5 minutes or less left in Q4 or overtime,
> the team may add liquidity once, to keep the pool deep. It is withdrawn when the market halts,
> or at the final horn, and it is never counted as a fan.

### 9.2 Defense in depth for trading

- `services.ts` `assertTradable` also requires the Authority LpPosition to exist with shares > 0
  (one more account in the quote's existing read). A reserve-only pool is never quoted.
- `sponsor/validate.ts` refuses to co-sign a swap on a market whose on-chain GameMarket is not
  `open` or whose Authority LpPosition is absent (`SPONSOR_MARKET_CLOSED`).

### 9.3 Push routes (`packages/api/src/push.ts`, new, registered from `app.ts`)

All are under `/api/v1/push/*`:

- **Gates:** `GET /push/key`, `POST /push/subscribe`, `/push/teams` and `/push/rotate` sit behind
  `requireFlags('FLAG_CLUTCH')` and the VAPID gate (without `VAPID_PUBLIC_KEY`: 404
  `NOT_FOUND`, "Pings are not set up on this server"). **`POST /push/unsubscribe` is never gated**
  by flag, VAPID or IP bucket, so opting out always works; it needs the `auth` secret.
- **Same origin only.** Every POST takes its body through the existing `body()` helper
  (`required: true`, `application/json`), so `text/plain` gets 415 and a cross-origin JSON POST
  fails its preflight (the global CORS stays GET-only). The web calls these routes on its own
  origin; a `NEXT_PUBLIC_API_BASE` on another origin is not supported for push.
- **Headers:** `cache-control: no-store`.
- **Body limit:** 4 KB for `/push/*`.

| Route                    | Request                        | 200                                             | Errors                                                                              |
| ------------------------ | ------------------------------ | ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /push/key`          | –                              | `PushKeyResponseSchema` (`deps.vapidPublicKey`) | 404                                                                                 |
| `POST /push/subscribe`   | `PushSubscribeRequestSchema`   | `PushStateResponseSchema`                       | 400, 413, 415, 429, 503 `PUSH_FULL` when 50,000 rows exist and this endpoint is new |
| `POST /push/teams`       | `PushTeamsRequestSchema`       | `PushStateResponseSchema`                       | 404 when no row matches endpoint hash + auth                                        |
| `POST /push/rotate`      | `PushRotateRequestSchema`      | `PushStateResponseSchema`                       | 404 when the old pair does not match                                                |
| `POST /push/unsubscribe` | `PushUnsubscribeRequestSchema` | `PushRemovedResponseSchema`                     | – (idempotent: `removed:false`)                                                     |

- **Rate limits** (`rateLimitTake`, refunded on a server-side failure like the faucet), 429 with
  `retry-after`:
  - 20 per hour per `push:ip:<hashIp(ipBucket, ipSalt)>`, where `ipBucket` is the IPv4 address or
    the IPv6 /64 prefix;
  - 10 per hour per `push:e:<endpointHash>`;
  - 500 **new** endpoints per hour site-wide (`push:new`), so the 50,000-row cap cannot be filled
    quickly to lock out real users.

  The raw IP is never stored or logged; the hash exists only as a bucket key, pruned after 2 h.
- **Auth for change and delete:** the stored `auth` secret must match, compared in constant time
  over sha256 digests. A subscribe for a known endpoint replaces the keys and teams: the endpoint
  is an unguessable capability, and a replaced key only makes pushes unreadable to whoever
  replaced it.
- **Logging:** never the endpoint or the keys; `endpointHash.slice(0, 8)` only.
- **Config:** `ApiDeps.vapidPublicKey?: string` from `VAPID_PUBLIC_KEY` (`packages/api/src/config.ts`),
  checked against the base64url pattern at load. The private key never reaches the API.

### 9.4 As built by the foundation (deviations and additions)

The foundation commit follows sections 7 to 9 with these changes, each for the reason given:

- **`PUSH_FULL`** is `code: RATE_LIMITED`, `status: 503`, `reason: 'PUSH_FULL'`, with
  `retry-after: 3600`. `HoragonErrorCode` is a closed set that `docs/errors.md` documents, so no
  new code was added for one answer.
- **Sponsor guard (9.2).** `sponsor/validate.ts` exports `swappedMarkets(tx)` (the markets of the
  transaction's pm-AMM `swap` instructions; claims and redeems are no swaps and still pass). The
  read lives in `sponsor/submit.ts`, as step 9 right before the simulation, so a refusal releases
  the reservation like a failed simulation. It checks the Authority LpPosition only, not the
  GameMarket status: `halt` withdraws every Authority share and closes that account in the same
  instruction, so its absence is the halt as the pool sees it. The answer is `MARKET_HALTED`
  (409, what the trade screen already explains) with `reason: 'SPONSOR_MARKET_CLOSED'`.
- **Quote guard (9.2).** `ChainReader.lpShares(market, owner)` reads the LpPosition with its own
  1 s cache (one `getMultipleAccountsInfo` per market per second), next to the market's own read.
  An absent account counts as 0 shares: the quote fails closed with `MARKET_HALTED`.
- **Quote guard read in parallel (review fix).** `quote` reads the DB row, then the market and
  the Authority LpPosition together (`Promise.all`): a Horagon market's pm-AMM authority is the
  program's Authority PDA, so the LpPosition address is known before the market is read.
- **`withdrawLagSecs`** needs the halt's block time, which the detail did not carry. The route
  reads it with the existing `haltTimeReader` (finalized only, 2 s timeout, kept for the app's
  life), and only when a row has `withdrawn_at` and the winner market has a `halt_sig`.
- **`depth.probeUsdc`** is `CLUTCH_DEFAULTS.depthProbeUsdc`: the row stores no probe size. A
  keeper override of the probe must therefore not be used in production.
- **`VAPID_PUBLIC_KEY`** that is set but malformed is logged by name and treated as unset (pings
  off, 404); it never stops the API.
- **DB additions:** `getPushSubscription(db, endpointHash)` (the API reads the row to compare
  `auth` in constant time, then writes with the `hash + auth` predicate as well);
  `rotatePushSubscription` returns the new row or null; `sweepPushSubscriptions` and
  `prunePushRateLimits` take an optional `now` for tests; `PUSHED_MARKETS_KEPT = 16`.
  `ClutchRow`, `NewClutch`, `ClutchPatch`, `PushSubscriptionRow`, `PushTarget` are exported types,
  and `CLUTCH_STATES`, `CLUTCH_SKIP_REASONS`, `CLUTCH_WITHDRAW_PATHS` the value lists.
- **SDK additions:** `ClutchWithdrawPathSchema`, `PushTeamsSchema`, `CLUTCH_MODES` /
  `ClutchMode`, `DEPTH_PROBE_RAW`, and the inferred types (`ClutchEvent`, `Push*Request`,
  `Push*Response`). `pm-amm/lp.ts` is exported from the root entry and the `./pm-amm` subpath;
  `depthOf` / `withDeposit` from the root and `./math`. `buildDepositLiquidityIx` refuses an
  amount of 0 or above u64. `LP_POSITION_DISCRIMINATOR` and `LP_POSITION_LEN` are exported.
- **API layout:** the push routes are a sub-app (`pushRoutes(deps, clientIp)`) mounted at
  `/api/v1/push`; the zod hook both apps use moved to `packages/api/src/validation.ts`. The
  global CORS stays GET-only, so a cross-origin preflight for a POST gets no `POST` in
  `access-control-allow-methods`.
- **Rate-limit refunds:** a wrong `auth` (404) keeps its tokens spent; a 429 from a later bucket,
  a 503 or a server fault gives the taken tokens back.
- **`packages/db/test/db.test.ts`** lists the two new tables (its truncate and its table list).

## 10. The push sender (keeper)

`apps/keeper/src/clutch/push.ts`, using `web-push` (exact pin, for example `3.6.7`, plus
`@types/web-push`; `osv-scanner` must stay clean).

- **Config:** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (the site's `https:` URL;
  Apple refuses a malformed subject with 403 `BadJwtToken`; no person's address in the repo). If
  any is unset or invalid, push is off: one `log.warn('push off: VAPID not set')` at start and one
  `push-off` alert, and the reserve still works. Keys are never logged.
- **Fan-out:** `PushQueue` holds an in-memory queue with concurrency 4. The runner **enqueues**
  `{ market, gameId, teams: [away, home], text }` once the deposit outcome is known (4.3 step 5,
  4.4). Nobody awaits a push.
- **Per job:** keyset pages of `pushTargetsPage(..., 500)` until empty. For each row:
  1. re-check `isPushServiceUrl(endpoint)` (skip and delete if it fails);
  2. `claimPush(id, market)`, skipping the row if already claimed;
  3. `webpush.sendNotification({ endpoint, keys }, payload, { TTL: 300, urgency: 'high', topic,
     timeout: 10_000, vapidDetails })`.

  The topic is `c` plus the first 31 characters of the market pubkey. TTL is 300 s because a ping
  more than 5 min old is noise.
- **Results:** every result is mapped to `{ statusCode, hash8 }` (or `{ statusCode: 'timeout',
  hash8 }`) **before** any log or ops line. A `WebPushError` carries the endpoint, headers and
  body, so it is never logged or passed to `errorSummary`.
  - 201/202 counts as sent;
  - 404/410 deletes the subscription and counts as gone;
  - 400/403/413 are counted as rejected and not retried. When more than half of a job's sends
    are rejected, alert `push-rejected` pages (most likely a VAPID problem on our side). Rejected
    rows are **not** deleted (section 17);
  - 429/5xx/timeout is counted as failed and not retried: each subscription gets at most one push
    per market.

  The totals go into `push_targets`, `push_sent` and `push_gone` on the row, and into ops line
  `clutch-push`.
- **Housekeeping** (hourly, 6.3): `sweepPushSubscriptions(90 days)` and `prunePushRateLimits(2 h)`.
- **Payload** (JSON, under 300 bytes), built by `clutchPushText` in `apps/keeper/src/clutch/text.ts`:

  ```json
  { "v": 1, "title": "MEM 101 · PHI 99 · Q4 3:12",
    "body": "Play-money pool just got deeper; open until our first read of the final.",
    "path": "/game/nba-401910007", "tag": "clutch:nba-401910007" }
  ```

  - The title is away team, away score, home team, home score (the scorebug's order), then the
    clock as `Q4 3:12`, `OT 2:01` or `2OT 0:59` (the web's `periodLabel` rule).
  - When no deposit was confirmed (`skipped`, `failed`, unresolved, or `dry`), the body is "A close
    finish in a play-money game; open until our first read of the final."
  - The phrase "open until our first read of the final" matches `OPEN_UNTIL_FINAL` in the web
    copy, so the promise is the same everywhere.

## 11. Web

The premium-product-ui standard applies. The product's metaphor is the dial and its Tape. The
reserve is drawn as **a mark on the Tape at the moment it entered**. It is never a fan tick and
never a needle move, because it moved no price.

### 11.1 Opt-in control (follow panel on `/`)

Where: inside the existing `<details data-follow>` in `components/chrono/board-view.tsx`, under
the chip `<fieldset>`. `BoardView` gets a `pingSlot?: ReactNode` and a `pingSummary?: string`
prop; `tonight-board.tsx` passes `<PingToggle follows={follows} />` and the summary, so the
closed panel reads "Following MEM, TOR · pings on". `board-view.tsx` itself imports no push code.

Files and what they may import:

- `components/chrono/ping-toggle.tsx` (client, on `/` first load) imports only
  `lib/push/state.ts` and `lib/push/copy.ts`: pure, no value from any `@horagon/sdk` entry (types
  only), no zod.
- `lib/push/copy.ts` holds the copy and its own numbers (6 points, 5 minutes). A test
  (`push-copy.test.ts`) imports `CLUTCH_DEFAULTS` from the SDK and pins them, as
  `test/me.test.tsx` does for `NIGHTS_TARGET`.
- `lib/push/client.ts` (registration, subscribe, API calls, guards written by hand, no zod,
  nothing from `@horagon/sdk`) is loaded through `import()`. The `<details>` `toggle` event
  prefetches it and fetches `/push/key` once; the key result is cached in module scope, so
  reopening the panel does not fetch again. `/` makes no extra request on first paint.

Order of checks when the panel opens:

1. iOS or iPadOS not installed (iPhone/iPad user agent, or `navigator.platform === 'MacIntel' &&
   navigator.maxTouchPoints > 1`; installed means `navigator.standalone === true` or
   `matchMedia('(display-mode: standalone)').matches`). This runs **before** the support check,
   because Safari hides `PushManager` and `Notification` until installed.
2. Unsupported (no `serviceWorker`, `PushManager` or `Notification`).
3. Mirror says on: show "on" (with "Turn off" working) even if `/push/key` 404s, so opting out
   always works.
4. `/push/key` 404 or not yet answered: nothing.
5. Reconcile: `getSubscription()` against the mirror `horagon.push.v1 = { endpoint, auth, key }`.
   A different endpoint, or a `key` that no longer equals `/push/key`, re-subscribes and calls
   `/push/rotate`. Null while the mirror says on shows off and calls `/push/unsubscribe` with the
   mirror's endpoint and auth.

| State                                                               | Shown (exact copy)                                                                                                                                                                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| iOS, not installed                                                  | muted line: "On iPhone or iPad, add Horagon to your Home Screen and open it from there to turn pings on. The Home Screen app keeps its own follows and play wallet: export your key first to keep it." |
| unsupported                                                         | muted line: "This browser cannot receive pings."                                                                                                                                                       |
| feature off (`/push/key` 404) and mirror off, or check not yet made | nothing                                                                                                                                                                                                |
| no follows                                                          | switch with `aria-disabled="true"`, then the line "Follow a team first." (`aria-describedby`)                                                                                                          |
| off                                                                 | switch `aria-checked="false"`                                                                                                                                                                          |
| asking                                                              | switch `aria-disabled="true"`; status "Waiting for your browser…"; after 30 s, or when the result is `'default'`, back to off with status "No answer from the browser. Pings stay off."                |
| saving                                                              | switch `aria-disabled="true"`; status "Saving…"                                                                                                                                                        |
| on                                                                  | switch `aria-checked="true"`; status "Pings on · MEM, PHI" (more than 3 teams: "Pings on · 12 teams")                                                                                                  |
| denied (`Notification.permission === 'denied'`)                     | status "Pings are blocked for Horagon in this browser. Allow notifications for this site, then reload."                                                                                                |
| 429                                                                 | status "Too many changes for now. Pings stay as they were; this retries in N min." (pending teams kept, retried after `retry-after`)                                                                   |
| 503 `PUSH_FULL`                                                     | status "Pings are full for now. Your follows still work."                                                                                                                                              |
| error                                                               | status "Pings could not be turned on." with a "Try again" button                                                                                                                                       |

The control is one `role="switch"` button with the stable accessible name "Ping me when a followed
game gets close", and one persistent `role="status"` element, in the DOM from the start, that
carries every status line above. The switch never uses `disabled` (focus would drop to the body);
it uses `aria-disabled` and ignores presses while set. After turning off, focus stays on the
switch.

Under the switch, always while the control shows, there are two muted 12 px lines:

- "At most one ping per game, when a team you follow is within 6 points with 5 minutes or less to
  play."
- "No account and no email. Horagon keeps this browser's push address, the teams you follow and
  the games it pinged; Turn off deletes them."

Behaviour:

- Turning on: in the click handler, **synchronously**, `Notification.requestPermission()` (from
  `state.ts`, before any `await`, so WebKit and Firefox see the user gesture). Then await
  `client.ts` (already prefetched), `navigator.serviceWorker.register('/sw.js', { scope: '/' })`
  (registration happens only here, **never on page load**), `pushManager.subscribe({
  userVisibleOnly: true, applicationServerKey })`, `POST /push/subscribe` with `meTeams(follows)`,
  and the mirror. Then one local notification from the registration: "Pings on for MEM, PHI.
  This is what one looks like." (it proves the operating system shows them, at no server cost).
- A follow change while on: `POST /push/teams`, debounced 1 s. Removing the last follow turns
  pings off.
- Turning off: `subscription.unsubscribe()` **always** runs locally, even when the server call
  fails or answers 429; then `POST /push/unsubscribe` (best effort) with the mirror's endpoint
  and auth; then the mirror is cleared.

Tap targets are at least 44 px (`min-h-11`), as the chips are. There is no animation, apart from
the existing `motion-safe` press scale.

### 11.2 Service worker (`apps/web/public/sw.js`, plain JS, about 60 lines)

- `push`: always `event.waitUntil(showNotification(...))`, including on a parse failure (Safari
  revokes a subscription after silent pushes). Accept the payload only when `v === 1` and `path`
  matches `^/game/[a-z]{2,8}-[A-Za-z0-9]{1,16}$`; otherwise use `/`. Options: `{ body, tag,
  renotify: false, icon: '/icons/icon-192.png', data: { path } }`. No `badge`: Android draws a
  full-colour PNG badge as a white square, and a monochrome mask asset is a follow-up. A missing
  or broken payload shows "Horagon" / "A followed game is close." Untrusted text is used only as
  notification text, never as HTML or a URL.
- `notificationclick`: close it, focus an open window on the same path if there is one, otherwise
  `clients.openWindow(new URL(path, self.location.origin))`. Always same-origin.
- `pushsubscriptionchange`: when `event.oldSubscription` is present, re-subscribe with its
  `options.applicationServerKey` and `POST /api/v1/push/rotate` with the old endpoint and auth.
  Best effort; the panel's reconcile (11.1 step 5) covers the rest.
- No `fetch` handler, no Cache API, no `importScripts`, no `skipWaiting` or `clients.claim`: the
  worker cannot cache the API or change how any page loads.
- Serving: exclude `sw\.js` in the `proxy.ts` matcher. `next.config.ts` `headers()` gives `/sw.js`
  `Cache-Control: no-cache`, `Content-Type: application/javascript; charset=utf-8` and
  `Content-Security-Policy: default-src 'self'`. `lib/csp.ts` adds `['worker-src', "'self'"]`,
  because `'strict-dynamic'` in `script-src` must not decide the worker. No `connect-src` change
  is needed (`pushManager.subscribe` runs inside the browser); do not widen it. `csp.test.ts`
  pins this.
- Kill switch: a `sw.js` that calls `self.registration.unregister()` on `activate`, kept in the
  runbook's retirement procedure.

### 11.3 Team liquidity on the game page

- **Data:** `lib/api-lean-game.ts` adds `clutch: optional(nullable(object<ClutchEvent>(...)))`,
  and `test/api-lean-game.test.ts` adds captures with each state plus every one-field break.
- **Model:** `lib/chrono/clutch-reserve.ts` (pure, numbers copied and pinned like 11.1) does
  `clutchView(event, game) -> { brief, lines, links, mark } | null`, and returns null for
  `dry-run` and `pending`.
- **Brief** (`ClutchBrief` in `components/chrono/clutch-line.tsx`), one line placed near
  `StateLine` / `WhoMoved`, above the fold on a phone, in ink, for `active`, `withdrawn` and
  `collected`:
  "Team liquidity +1,000 mUSDC at Q4 4:51 · a 10 mUSDC buy now would move the price 0.9
  percentage points, 2.4 before · Team liquidity deposit transaction". After withdrawal "now"
  becomes "after it".
- **Detail** (`ClutchLine`, same file, no hooks, server-renderable), after `<AgentLine>`, mono
  12 px muted:

  | State                                          | Line 1                                                                                | Line 2                                                                                                                                                          |
  | ---------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | active                                         | "Team liquidity · Q4 4:51 · 1,000 mUSDC from the team wallet, never counted as a fan" | "A 10 mUSDC buy would move the price 2.4 percentage points before it, 0.9 after. It is withdrawn when the market halts."                                        |
  | withdrawn, path `halt`/`cli`                   | same line 1                                                                           | "… 0.9 after. Withdrawn with the halt."                                                                                                                         |
  | withdrawn, path `horn`                         | same line 1                                                                           | "… 0.9 after. Withdrawn at the final horn, before the halt."                                                                                                    |
  | withdrawn, path `watcher`/`split`/`ops`/`late` | same line 1                                                                           | "… 0.9 after. Withdrawn N s after the halt."                                                                                                                    |
  | withdraw refused                               | same line 1                                                                           | "… 0.9 after. Kept until settlement; trading had closed."                                                                                                       |
  | collected                                      | same line 1                                                                           | "… 1,001.00 in, 812.40 back to the team wallet. The reference agent trades this pool too, so part of the difference is team money moving between team wallets." |
  | depth not clean                                | same line 1                                                                           | "… (simulated at the same price; other trades landed between the reads)."                                                                                       |
  | depth null                                     | same line 1                                                                           | "Depth not measured." plus the state's ending                                                                                                                   |
  | skipped (balance, sol)                         | "Team liquidity · Q4 4:51 · none this time: the team wallet was short."               | –                                                                                                                                                               |
  | failed                                         | "Team liquidity · Q4 4:51 · the deposit did not land."                                | –                                                                                                                                                               |
  - Percentage points are `bps / 100` with one decimal.
  - The clock and units are glued with U+00A0 (`glue()`).
  - The score is not repeated (the scorebug shows it).
  - Links "Team liquidity deposit transaction" and "Team liquidity withdraw transaction" through
    `explorerTx`, each shown only when its signature exists, with a hit area of at least 24 px
    (WCAG 2.5.8).
- **Tape mark:** one mark at `depositedAt` on the still Tape and on the chart: an 8 px diamond in
  `brass-700` outline (contrast ≥ 3:1 against the Tape background, WCAG 1.4.11, checked in the
  test), at the plot's foot beside the move ticks, distinct by **shape** from the agent, fan and
  other bars. The Tape legend adds "◆ Team liquidity" as a `Glyph` (`clutch` added to
  `public/glyphs.svg`), never a font character. On the chart, the mark is a `TapeMarker` in the
  existing marker list. The mark has no motion; with reduced motion it is identical. The plot
  stays `aria-hidden`, and the words carry the meaning.
- **Resolution card** (`components/chrono/resolution-card.tsx`): a row "Team liquidity" with links
  "Deposit", "Withdraw" and "Collect" (explorer), after the halt link. `/verify` gets nothing new:
  the brief says "/verify **or** the game page", and the game page carries it.

### 11.4 Budgets

- The web lane records `node apps/web/scripts/size.mjs` **before** its first change and after, and
  puts both in its commit message.
- `/` gains only `ping-toggle.tsx` + `lib/push/state.ts` + `lib/push/copy.ts`, an estimated 2 kB
  gzip. `lib/push/client.ts` is a separate chunk.
- `/game/[id]` gains `clutch-line.tsx` + `clutch-reserve.ts` + the guard, an estimated 2 kB.
- After `pnpm build`, size.mjs must stay at or under 200,000 / 240,000 / 900,000 B, with no zod on
  `/` or `/game/[id]`.
- `first-load-graph.test.ts` pins that `lib/push/client` is reachable only through `import()`,
  and that no `@horagon/sdk` value reaches `/` through the new files.

### 11.5 As built by the web lane (deviations and additions)

The web lane follows 11.1 to 11.4 with these changes, each for the reason given:

- **The switch's state machine** is `PingControl` in `lib/push/state.ts`: a class with no React
  and no DOM (mount, open, press, retry, setFollows, dispose). `ping-toggle.tsx` binds it with
  `useSyncExternalStore`. The web tests run in node with no DOM, so every state of the 11.1
  table is driven through the machine with a fake browser, client and timers
  (`test/ping-toggle.test.tsx`); `test/push-client.test.ts` covers `client.ts` against a fake
  service worker container and fetch.
- **`tonight-board.tsx`** mounts the switch only once the follows are read from the browser, so
  the empty first render is never taken for "the last follow is gone".
- **429 on turning on** retries the same subscribe after `retry-after`, as the status line says
  ("this retries in N min"); the permission is not asked again.
- **404 on `/push/teams`** (the server no longer knows this browser) turns the switch off with
  "Pings could not be turned on." and "Try again", which subscribes afresh. A 404 on `/push/rotate`
  during the reconcile drops the browser's subscription and shows off.
- **`components/glyph.tsx`** is touched (outside 13.3's list): `GlyphName` gains `clutch`, the
  type of the new sprite symbol. The symbol is a hollow diamond, apart by shape from the filled ◆
  of a fan's entry on the dial.
- **The chart's mark** is not a `TapeMarker`: lightweight-charts series markers have no diamond
  shape. The chart draws the diamond in the existing `MoveRug` primitive (the canvas layer of the
  who-moved ticks), and the still Tape draws the same 8 px SVG diamond. Both stand 10 px above
  the plot's foot (`CLUTCH_MARK.lift`), over the tick row, because the guard swap lands in the
  deposit's own transaction and its tick stands on the same slot.
- **The brief** starts with the same hollow diamond glyph, so the words point at the mark. The
  glyph in the brief and in the Tape legend keeps the words' colour: brass stays on the drawing
  itself (`CLUTCH_MARK`, from `ROLES`), because the brass ration (R36) and the old-name ratchet
  in `test/chrono-tokens.test.ts` let no new file use a brass class or an old `COLORS` key. With
  `depth: null` the brief is "Team liquidity +1,000 mUSDC at Q4 4:51" alone.
- **Withdrawn by the watcher, split, ops or late path with no known lag** reads "Withdrawn after
  the halt."; a `withdrawn` row with no path reads "Withdrawn.".
- **Review fixes (push):**
  - `/push/rotate` is idempotent: when the old pair is unknown but the new endpoint's row exists
    and its auth equals the request's new auth, it answers 200 with that row's teams. The service
    worker's `pushsubscriptionchange` cannot update the page's mirror, so the page's reconcile
    repeats the rotate from the old pair; before this fix that 404 turned working pings off.
  - Turning off when the client chunk cannot load drops the browser's subscription inline
    (`dropLocalSubscription`, no chunk); if even that fails the switch stays on with "Pings are
    still on in this browser: turning them off did not finish. Press the switch to try again."
    A live subscription is never shown as off. The server row then answers 404/410 to the next
    push and the keeper deletes it.
  - The mirror keeps the teams the server confirmed (`teams`). After the panel opens, after a
    successful turn on (follows can change during the prompt) and after each confirmed update,
    a list that differs from it is sent again (1 s debounce), so a change dropped by leaving the
    page within the second reaches the server at the next open.
  - `pushKey()` returns null only on 404; any other failure rejects, so the next opening of the
    panel asks again instead of hiding the switch for the page view.
  - Turning on drops a browser subscription made with another VAPID key before subscribing
    (`subscribe()` would throw InvalidStateError).
- **`test/csp.test.ts`** allows `lib/push/client.ts` exactly two `fetch` calls, both on the fixed
  same-origin base `/api/v1/push` (`'self'` in connect-src).
- **Sizes** (`node apps/web/scripts/size.mjs`, gzip -9): before, measured on d95a618 plus the
  `clutch` guard in `lib/api-lean-game.ts` (the foundation's `GameDetail.clutch` failed the web
  typecheck without it): `/` 180,362 B, `/game/[id]` 202,733 B, whole site 556,128 B. After:
  `/` 183,496 B (+3,134 B: the switch and its state machine; 16,504 B to spare), `/game/[id]`
  205,094 B (+2,361 B; 34,906 B to spare), whole site 562,973 B over 42 files (the push client is
  the new chunk). Every gate green, no zod on `/` or `/game/[id]`.

## 12. Indexer and metrics impact

- **Reserve deposits are not swaps.** The indexer never makes trade rows from `deposit_liquidity`.
- **`externalLp`:** `indexOnce` gets `reserveLp: PublicKey` (from `main.ts`:
  `cfg.attestor.publicKey`). The depositor is the deposit instruction's **own signer account**
  (`accounts[0]`), not `signers[1]`. A deposit by `reserveLp` does not set `externalLp` and does
  not page; any other depositor still does. A reserve deposit that lands on a market that is not
  open is paged by the runner and the watcher (`clutch-late-deposit`), which read the status.
- **The guard swap** (1 mUSDC, once per reserve) is a real swap by the attestor, a team wallet:
  the indexer records it, activity shows it under team, and fan counting never counts it. The
  reference agent's fan-lag check (`agent/agent.ts`, where `lastFanTradeAt` is read) ignores swaps
  by the attestor wallet, so the guard does not make it step back for 90 s.
- **Withdraw, residual claims, redeem, claim:** withdraws and `claim_lp_residuals` are already
  ignored. The reserve's `redeem_pair` and `claim_winnings` go into `redeems_claims` under the
  attestor's wallet, like any wallet's: per-wallet data only, never a fan count.
- **Fan counting** (`scripts/count-fans.mjs`, `docs/metrics.md`): unchanged. The attestor is
  already a team wallet in `docs/metrics-wallets.json`; the file is not touched, and neither is
  `docs/metrics.md`.
- **The reference agent in a deeper pool:** it sizes swaps against current depth, so it spends
  more per move and its paced budget runs out sooner; the price can then lag the model in the
  last minutes. It also trades against the reserve, so part of the reserve's published result is
  the agent's: team money moving between team wallets. The keeper lane runs `agent/sim` with a
  reserve fixture and records the effect in its commit message; the page says it (11.3,
  collected).
- **Price points:** the deposit does not move the price (8.3 test); the guard swap moves it by
  its quoted amount. `GET /markets/{pubkey}` `liquidityUsdc` honestly shows the deeper pool.

## 13. Work split

### 13.1 Foundation (one builder, first, then commit)

| Owns                                                                                                                                                                                                                                        | Content                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `packages/db/src/schema.ts`, `packages/db/src/clutch.ts`, `packages/db/src/index.ts`, `packages/db/migrations/0006_clutch_window.sql`, `packages/db/migrations/meta/*`                                                                      | Section 7                                                                                                                          |
| `packages/db/test/clutch.test.ts`                                                                                                                                                                                                           | Section 14                                                                                                                         |
| `packages/sdk/src/clutch.ts`, `packages/sdk/src/schemas.ts`, `packages/sdk/src/pm-amm/lp.ts`, `packages/sdk/src/pm-amm/index.ts`, `packages/sdk/src/math/depth.ts`, `packages/sdk/src/math/index.ts`, `packages/sdk/src/index.ts` (exports) | Section 8                                                                                                                          |
| `packages/sdk/test/pm-amm/lp.test.ts`, `packages/sdk/test/math/depth.test.ts`, `packages/sdk/test/clutch-schemas.test.ts`                                                                                                                   | Section 14                                                                                                                         |
| `packages/api/src/push.ts`, `packages/api/src/app.ts`, `packages/api/src/views.ts`, `packages/api/src/deps.ts`, `packages/api/src/config.ts`, `packages/api/src/services.ts`, `packages/api/src/sponsor/validate.ts`                        | Section 9                                                                                                                          |
| `packages/api/test/push.test.ts`, `packages/api/test/clutch-detail.test.ts`, edits to the services and sponsor tests                                                                                                                        | Section 14                                                                                                                         |
| `.env.example`                                                                                                                                                                                                                              | `CLUTCH_MODE`, `KEEPER_CLUTCH`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (keeper only, never Vercel), `VAPID_SUBJECT`; empty values |

Gate: `pnpm --filter @horagon/db test`, `pnpm --filter @horagon/sdk test`, `pnpm --filter
@horagon/api test`, typecheck of all three, and biome. After that commit, the two lanes start in
parallel from it.

### 13.2 Keeper lane

It owns the following and nothing else:

- `apps/keeper/src/clutch/*` (new: `config.ts`, `detector.ts`, `runner.ts`, `reserve.ts`,
  `halt-bundle.ts`, `watcher.ts`, `collect.ts`, `push.ts`, `text.ts`, `service.ts`);
- `apps/keeper/src/tick.ts`, `main.ts`, `config.ts`, `executor.ts` (`precheck`, `onAttempt`,
  `SendResult.slot`; no behaviour change when unused), `indexer.ts`, `treasury.ts` (`topUpNeed`
  export only), `agent/agent.ts` (fan-lag ignores the attestor), `ops/cli.ts` (`halt`,
  `clutch-withdraw`), `ops/watchdog.ts` (`clutchInvariant`);
- `apps/keeper/package.json`, `pnpm-lock.yaml` (the only lane that adds a dependency);
- `apps/keeper/test/clutch-*.test.ts`, plus edits to `tick.test.ts`, the indexer tests,
  `executor.test.ts`, `config.test.ts`, `treasury.test.ts`, the agent tests and the watchdog
  tests;
- `docs/runbook.md` (alert rows `clutch`, `clutch-skipped`, `clutch-failed`, `clutch-late-deposit`,
  `clutch-halt-split`, `clutch-stuck`, `clutch-unread`, `clutch-withdrawn-late`,
  `clutch-watch-failing`, `clutch-invariant`, `clutch-config`, `push-off`, `push-rejected`; a
  procedure "N. Clutch Window" with `clutch-withdraw`; "F. Halt by hand" notes the reserve; a
  "Retire push" procedure: truncate `push_subscriptions`, ship the kill-switch `sw.js`);
- `docs/security.md` (the attestor can deposit, swap the guard and withdraw its own pm-AMM LP; the
  push SSRF allowlist; VAPID key placement);
- sections 3–6, 10 and 12 of this file.

Gate: `pnpm --filter @horagon/keeper test` and typecheck (`runbook.test.ts` must pass with the
new alert keys).

### 13.3 Web lane

It owns the following and nothing else:

- `apps/web/public/sw.js`, `apps/web/public/glyphs.svg`;
- `apps/web/lib/push/*` (new: `state.ts`, `client.ts`, `copy.ts`),
  `apps/web/lib/chrono/clutch-reserve.ts` (new), `apps/web/lib/api-lean-game.ts`,
  `apps/web/lib/csp.ts`;
- `apps/web/proxy.ts`, `apps/web/next.config.ts`;
- `apps/web/components/chrono/ping-toggle.tsx`, `clutch-line.tsx` (new), `board-view.tsx`,
  `game-screen.tsx`, `tape.tsx`, `tape-chart.tsx`, `move-glyph.tsx`, `resolution-card.tsx`,
  `apps/web/components/tonight-board.tsx`, `apps/web/lib/chrono/tape.ts`;
- `apps/web/test/*` for these, and section 11 of this file.

It never edits `apps/web/AGENTS.md`, `PLAY_MONEY_NOTICE` or the 18+ text. Gate: `pnpm --filter
@horagon/web test`, typecheck, `pnpm build`, then `node apps/web/scripts/size.mjs` (before and
after), plus screenshots at 390, 768 and 1440 of every state in 11.1 and 11.3 (light only).

There is no shared file between the two lanes. If either needs a foundation change, it asks the
lead, who makes it on top.

## 14. Tests to write (vitest, test-first)

**db** (`packages/db/test/clutch.test.ts`, PGlite):

- the migration applies;
- `reserveClutch` returns true once and false for the same market;
- every CHECK refuses a bad row (state, skip pair, shares pattern, withdraw path, withdrawn without
  `withdrawn_at`, `settled_at` on an active row, more than 8 attempt signatures);
- `unsettledClutches` returns every state until `settled_at` is set;
- `appendClutchAttempt` only appends while `pending` and keeps the highest height;
- push upsert replaces by `endpoint_hash`; teams update, rotate and delete need the matching
  `auth`; rotate keeps `teams` and `pushed_markets`;
- `pushTargetsPage` matches either team, skips claimed markets, and pages by id with no overlap;
- `claimPush` is true once per market, and keeps at most 16 entries;
- the 90-day sweep and the 2 h `push:*` prune delete only what they should;
- the GIN index exists.

**sdk:**

- `lp.test.ts`: byte-for-byte equality with the vendored Anchor builders for deposit, withdraw
  (u128 at 2^64 + 1 and at 2^128 − 1) and claim_lp_residuals; `decodeLpPosition` on a built
  buffer; refuses a short or wrong-discriminator account; `decodeClockSysvar`;
  `lpInstructionName`.
- `depth.test.ts`: as in 8.3.
- `clutch-schemas.test.ts`:
  - `isPushServiceUrl` accepts the five hosts;
  - it refuses `http:`, `https://fcm.googleapis.com:8443/`, `https://user@fcm.googleapis.com/`,
    `https://127.0.0.1/`, `https://evil.com/fcm.googleapis.com`, `https://fcm.googleapis.com.evil.com/`
    and an endpoint over 1,024 characters;
  - team codes are deduped; more than 30 is refused;
  - `ClutchEventSchema` round-trips every `withdrawPath`.

**api:**

- `push.test.ts`:
  - 404 with the flag off, and with no VAPID key, for key, subscribe, teams and rotate;
  - unsubscribe still answers with the flag off, with no VAPID key, and past the IP bucket;
  - key route answers;
  - subscribe 200, then teams 200, then rotate 200, then unsubscribe `removed:true`, then
    `removed:false`;
  - wrong auth gives 404;
  - unknown push host gives 400;
  - extra field gives 400 (strict);
  - `text/plain` gives 415; a cross-origin preflight for a JSON POST is not allowed;
  - body over 4 KB gives 413;
  - the 21st request in an hour gives 429 with `retry-after`; two IPv6 addresses in one /64 share
    a bucket; the 501st new endpoint in an hour gives 429;
  - 50,000 rows give 503 for a new endpoint;
  - logs never contain the endpoint (pino destination capture);
  - `no-store`.
- `clutch-detail.test.ts`:
  - `clutch` is null with no row, null for `pending`, and each state maps (with `withdrawPath`,
    `withdrawLagSecs`, `withdrawRefused`, and `depth.clean` false using the simulated figure);
  - activity tallies are unchanged by a row;
  - the rule line appears only for a live or past reserve.
- services and sponsor: a pool whose Authority LpPosition is absent is not quoted
  (`MARKET_HALTED`) and not co-signed.

**keeper:**

- `clutch-detector.test.ts`: a table of conditions 1–9, at the edges: clock 300/301/60/59/0/null,
  margin 6/7, OT, price 0.40/0.399/0.60/0.601, Authority absent, chain-time end guard, stale feed,
  halted this tick, existing row, job in flight, flag read failure, bad `KEEPER_CLUTCH`, mode
  off/dry/on, PRACTICE.
- `clutch-reserve.test.ts`, with a fake chain extending `chain-fixtures.ts` with LpPosition,
  pm-AMM Market and Clock accounts:
  - insert-before-send, and every attempt signature on the row before its send;
  - instruction order: compute budget, three ATAs, guard swap, deposit;
  - `precheck` runs before every attempt and aborts on each failing condition (not open, Authority
    absent, `total_lp_shares == 0`, resolved, price outside the band, chain time, stale feed,
    balance), and a price that leaves the band before the send stops it with the no-deposit push;
  - a withdraw failure is a refusal only for pm-AMM's 6000/6002 or a program error with the Clock
    past `end_ts`; a 6000 from another program, or a compute failure, pages and retries;
  - the guard's 6004/6002 gives `failed` with no page;
  - a second tick never sends; the tick does not await the runner;
  - balance short (including under `topUpNeed`) gives `skipped` with no send;
  - a pre-read failure gives no row;
  - `ProgramFailure` gives `failed`;
  - `UnresolvedAttempt` stays `pending`, then W1 or W1b;
  - a deposit confirmed after a halt starts a withdraw at once and pages `clutch-late-deposit`;
  - depth: measured when clean, simulated when not, null when the after-read fails;
  - the push is enqueued after the outcome, with the matching text.
- `clutch-halt-bundle.test.ts`:
  - instruction order (withdraw, ATA, ATA, halt) and signers;
  - serialized size ≤ 1,232 for one signer and for guardian + attestor (H3), with and without
    the Authority ATA creates;
  - no reserve gives exactly today's `program.ix.halt`;
  - after `end_ts`, no bundle;
  - `absenceConfirmed` only for a read at a slot ≥ `lp_seen_slot`.
- `tick.test.ts` additions:
  - every `HaltRule` with reserve shares on chain sends the bundle and marks `withdrawn` (H1);
  - shares on chain and **no** DB row (or a failed DB read) still bundles;
  - an unconfirmed null read of an `active` row bundles the stored shares;
  - a bundle `ProgramFailure` (BadStatus, 3012, compute) starts the withdraw at once, and sends
    the plain halt unless BadStatus (5.4);
  - an `alreadyDone` bundle (halted elsewhere, reserve still present) does not mark `withdrawn`;
  - a halt with no reserve is byte-identical to today;
  - the Practice keeper never reads clutch rows (H2).
- `clutch-cli.test.ts` (H3 and `clutch-withdraw`): with the attestor key, a bundle signed by
  guardian + attestor; without it, a plain halt, the printed `clutch-withdraw` line and the ops
  line; the halt is never refused; `clutch-withdraw` is idempotent and works with the DB down.
- `clutch-watcher.test.ts`: W1, W1b (by block height, two clean reads; never by time alone), W2
  (halted elsewhere; halted this tick; Authority absent with the GameMarket still open; at
  `end_ts`; refused after `end_ts`; a `failed`, `skipped` and `withdrawn` row with shares still
  present), W5 (first horn frame; not on a tie), W3 (confirmed and unconfirmed absence; failed
  signatures filtered out), W6, redeem once, collect after resolve (with and without LpPosition;
  the 6011 retry, only for pm-AMM's 6011; 6011 with no YES or NO, or no LpPosition and no
  token, settles with nothing sent and counts every unrecorded earlier `claim_winnings` from its
  meta; a failed lookup, an unread listed transaction or an unread meta leaves the row
  `withdrawn`), `collected_usdc` from meta deltas, and running with `CLUTCH_MODE=off`, the
  flag off and a bad `KEEPER_CLUTCH`.
- `clutch-watchdog.test.ts`: `clutchInvariant` pages for attestor shares with the Authority absent
  before `end_ts`, not after `end_ts`, not with the Authority present, and works without the DB.
- `clutch-push.test.ts`:
  - payload text for a deposit and for no deposit, away team first, and OT/2OT clocks;
  - at most one send per subscription per market across two enqueues and a restart (DB claim);
  - pagination reaches every target;
  - 404/410 deletes; 400/403 is counted, not deleted, and pages `push-rejected` past half;
    429/500 is not retried;
  - serialized logs for 404, 410, 500 and a timeout contain no `https://`;
  - a non-allowlisted endpoint in the DB is never fetched;
  - VAPID unset turns push off while the reserve and the watcher still run.
- `executor.test.ts`: `precheck` runs before each attempt (after `alreadyLanded`), `onAttempt`
  runs before each send and a throw leaves it unsent; `slot` is returned; nothing changes without
  the hooks.
- Indexer: a reserve deposit (matched on `accounts[0]`) does not set `externalLp`; a stranger's
  deposit still does, including one in a two-signer transaction.
- Agent: the attestor's guard swap does not start the fan lag; any other wallet's swap still does.
- `treasury.test.ts`: `topUpNeed` matches today's transfer arithmetic.
- `config.test.ts`: `KEEPER_CLUTCH` bounds; `CLUTCH_MODE` values.

**web:**

- `ping-toggle.test.tsx`: every state row of 11.1 (mocked `navigator`, `Notification`, `fetch`);
  the iOS check runs before the support check (iPhone and iPadOS-as-Mac); permission is requested
  synchronously in the click, before any `await`; `'default'` returns to off; the asking state
  times out; turning off calls `subscription.unsubscribe()` even when the server answers 429 or
  fails; "on" shows with `/push/key` 404 when the mirror says on; reconcile re-subscribes on a
  changed endpoint or key; 429 keeps pending teams; one persistent `role="status"`; no
  `disabled` attribute; focus stays on the switch.
- `push-copy.test.ts`: the copied numbers equal `CLUTCH_DEFAULTS`.
- `push-sw.test.ts`: loads `public/sw.js` in a fake `self`; a bad path falls back to `/`; a broken
  payload still shows a notification inside `waitUntil`; a foreign origin is never opened;
  `pushsubscriptionchange` posts to `/push/rotate`; the file has no `fetch` listener, no `caches`
  and no `importScripts`.
- `clutch-line.test.tsx`: exact copy per state and per withdraw path, NBSP glue, links only when
  signatures exist, link names, dry-run renders nothing; the brief line per state.
- `chrono-tape.test.tsx`: the 8 px diamond at the slot of `depositedAt`, its contrast, and the
  legend entry only when a mark exists.
- `api-lean-game.test.ts`: captures.
- `csp.test.ts`: `worker-src 'self'`; no `connect-src` change; the `/sw.js` headers.
- The first-load graph test.
- `retired-claims.test.ts` and the copy tests stay green: none of the banned words, and no
  exclamation marks.

## 15. Risks and mitigations

| Risk                                                                   | Mitigation                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A halt leaves the reserve in the pool (trading continues)              | Bundle decided from chain reads (5.2) in H1 and H3; split path withdraws at once (5.4); W2 every tick on chain state for every unsettled row; W5 at the horn; watchdog `clutch-invariant` independent of the keeper; `clutch-withdraw` for a person |
| A deposit lands after a halt and re-bootstraps the empty pool at 50/50 | The guard swap in the deposit transaction fails 6004 on an empty pool and 6002 after `end_ts`, reverting the deposit; `precheck` before every attempt                                                                                               |
| The reserve blocks or delays a halt                                    | Every reserve send runs on the runner, off the tick; the split path sends the plain halt at once; no deposit in the last game minute                                                                                                                |
| A null read taken as "gone"                                            | `absenceConfirmed` (slot or signature) before any state leaves watching; stored shares are bundled until then                                                                                                                                       |
| A deposit lands between a halt's read and the halt (6.4)               | Runner post-confirmation read and W2 withdraw within seconds; `clutch-late-deposit` pages; program-level fix listed as a follow-up                                                                                                                  |
| A double deposit                                                       | PK on market plus insert-before-send; the watcher settles `pending` from attempt signatures and block height, never by resending                                                                                                                    |
| The wallet is short at the moment of truth                             | `skipped` row + page + honest copy; the reserve only uses what is above the treasury's next top-up need                                                                                                                                             |
| The withdraw is refused after `end_ts`                                 | Trading is closed on chain anyway; collected through `claim_lp_residuals` + `claim_winnings` after finalize; locked rent stated                                                                                                                     |
| The reserve loses play money to informed late flow                     | Capped at 1,000 mUSDC once per game; price band; withdrawn at the first horn frame; the Final halt unchanged; `spent_usdc` and `collected_usdc` public                                                                                              |
| The halt bundle exceeds compute                                        | YES/NO ATAs created at deposit; measured at 0.02 and 0.98 on a local chain: 665k of 1.4M at worst (2.1); any failure takes the split path                                                                                                           |
| A reserve-only pool is quoted or sponsored                             | `assertTradable` and the sponsor require the Authority LpPosition / an open GameMarket                                                                                                                                                              |
| Indexer pages `externalLp` for our own reserve                         | `reserveLp` exemption on the deposit's own signer account, tested                                                                                                                                                                                   |
| SSRF: the keeper POSTs to stored endpoints                             | Push-host allowlist in zod (API) **and** before every send (keeper); https only, no port, no userinfo                                                                                                                                               |
| Push spam or abuse of the routes                                       | Once per market per subscription (DB claim); IP (/64) and endpoint buckets; a site-wide new-endpoint bucket; same-origin JSON only; 4 KB bodies; 50,000-row cap; strict schemas                                                                     |
| Privacy                                                                | No IP, wallet or user agent stored; endpoint never logged (results mapped before logging); delete by `auth` secret; 404/410 rows deleted; 90-day sweep; rate-limit keys pruned; copy says what is kept                                              |
| Opting out fails                                                       | Unsubscribe is ungated; the browser-side unsubscribe always runs; the mirror keeps `auth`                                                                                                                                                           |
| Bundle size on `/`                                                     | Push client behind `import()`; no SDK value on `/`; key read only when the panel opens and cached; size gate run before and after                                                                                                                   |
| A CSP blocks the service worker                                        | `worker-src 'self'`; `/sw.js` outside the proxy matcher; e2e registration check in the lane's screenshot run                                                                                                                                        |
| iOS Web Push needs the app installed                                   | Checked first, with copy that warns about separate follows and play wallet                                                                                                                                                                          |
| A notification shows a stale clock, or reads like a real-money prompt  | TTL 300 s; "open until our first read of the final", never a promise about the price; "play-money" in the body                                                                                                                                      |
| Two features both called "clutch"                                      | Users read "Team liquidity"; the existing "Clutch" display rule keeps its word                                                                                                                                                                      |

## 16. Turning it on (lead, after the user approves)

1. Merge the three commits (foundation, keeper, web). Run the full gate.
2. On Surfpool, before anything else:
   - deposit with the guard swap (on an open pool; and on an emptied pool, where it must fail
     6004), halt bundle at prices 0.02, 0.5 and 0.98 (compute units must stay under 1,400,000
     with margin), split path, watcher withdraw, redeem and collect;
   - whether `withdraw_liquidity` pays `excess_yes/no` or only `claim_lp_residuals` does, and
     whether a withdraw is accepted after `end_ts` and after resolution.

   Record the figures and answers in sections 2, 4.3, 5.1 and 6.2. If halt + withdraw does not
   fit, the keeper lane makes the split path (5.4) the default and this file says so.

   Done on a local chain on 2026-12-02 (2.1). Halt + withdraw fits, so the bundle stays the
   default. The measurements changed the build: deposit and withdraw at 1,400,000 CU, the band
   0.40–0.60, refusal on 6000, and the collector's plan (6.2). The devnet simulation of the
   deposit (2.1, 2026-12-02) then confirmed the 0.40–0.60 band. Still open: the deposit on an
   NBA pool, the withdraw, bundle and collect under devnet's runtime, and a pool with an outside
   LP. On ET 2026-12-02 all but the last ran on real NBA pools: the deposit, the `horn` withdraw,
   the halt bundle and the collect (section 18); a pool with an outside LP is still not measured.
3. Generate VAPID keys locally: `npx web-push generate-vapid-keys`. The user puts the private key
   only in the keeper env on the VPS, and the public key in both Vercel and the keeper env.
   `VAPID_SUBJECT` is the site's https URL.
4. Run migration 0006 against production (the user's approval is needed).
5. Start with `CLUTCH_MODE=dry` and `FLAG_CLUTCH` on for one night. Dry is not silent: followers
   get real pings. Check the rows, the pushes, the copy and the watchdog check.
6. Switch to `CLUTCH_MODE=on`. Keep the link of one past game with a real event for the
   submission, since a judge may never see a live ping.

   Done: `FLAG_CLUTCH` on at 2026-12-03 01:16 UTC with the keeper at `CLUTCH_MODE=on`, after the
   read-only simulation on live NBA pools. The two past games with a real event are in section
   18.

## 17. Review log (revision 2)

Two reviews of revision 1 (commit c1d8bcb): funds safety and pm-AMM correctness, then product,
privacy and performance.

**Funds review, must fix (all accepted):**

1. Late deposit re-bootstraps an empty pool: `precheck` before every attempt (4.3), pre-read
   abort on `total_lp_shares == 0` or resolved, the guard swap closes it atomically (chosen over
   only stating it; its cost, one 1 mUSDC team swap per reserve, is disclosed and the agent's fan
   lag ignores it), W2 fires on "Authority LpPosition absent".
2. Slow deposit holds the tick: every reserve send moved to `ClutchRunner`; attempt signatures and
   `last_valid_height` stored before each send; W1b decides by status and block height.
   `maxWaitMs` is dropped.
3. Bundle `isDone` false positive: `isDone` also needs confirmed absence; `withdrawn` only from a
   confirmed signature or read; W2 covers every unsettled row in any state.
4. Null read as proof of absence: `absenceConfirmed` (slot ≥ `lp_seen_slot`, or a successful
   signature); stored shares bundled until then.
5. Compute and the split path: YES/NO ATAs created at deposit; Surfpool measurement at 0.02/0.98
   before `on`; the split path starts the withdraw at once and treats BadStatus (and an attempt-1
   simulation failure) as an immediate withdraw.
6. Guardian halt with the keeper down: `horagon-ops clutch-withdraw`, printed by the CLI; the
   watchdog `clutchInvariant` reads only the chain.
7. DB and tick-start dependence: attestor LpPosition and Clock in every `readChain`; bundling
   decided from the chain; `haltedIds` passed to `watch`.

**Funds review, should fix:**

1. Accepted: `collected_usdc` from meta deltas; excess payment verified on Surfpool; locked rent
   stated.
2. Accepted: after-read at `minContextSlot`, simulated figure and `depth_clean`.
3. Accepted: 0.10–0.90 price band.
4. Partly accepted: `agent/sim` run with a reserve and the effect disclosed in the copy. Rejected:
   capping the agent's sizing to pre-reserve depth, because it changes the agent's tested sizing
   for a once-per-game event; disclosure keeps the record honest without that risk.
5. Accepted: withdraw on the first horn frame (W5), except on a tie. Rejected: withdrawing at clock
   ≤ `minClockSecs`, because the last minute is the reserve's whole purpose; the horn withdraw
   already removes the sniping window the review describes.
6. Accepted: `assertTradable` and sponsor checks (9.2), moved into the foundation lane.
7. Accepted: withdraws first and off the tick; redeem and collect on the runner.
8. Accepted: `err === null` filter and decoded instruction names; attempt signatures make recovery
   rarely needed.
9. Accepted: copy per withdraw path; the rule line says "withdrawn when the market halts".
10. Accepted: depositor from `accounts[0]`. Changed: `clutch-late-deposit` pages from the runner
    and watcher, not the indexer, because only they read the live GameMarket status.
11. Accepted: size test for one and two signers, with and without ATA creates.
12. Accepted: `topUpNeed` floor, and the balance in `precheck`.
13. Accepted: chain time (`Clock` sysvar) for every `end_ts` comparison.
14. Accepted: a bad clutch or VAPID config disables only detect and push.

**Product review, must fix (all accepted):**

1. Icon `/icons/icon-192.png`; badge left out until a monochrome asset exists.
2. Numbers copied into `lib/push/copy.ts` and `clutch-reserve.ts`, pinned by a test; no SDK value
   on `/`.
3. Unsubscribe ungated; local `unsubscribe()` always runs; "on" shows without the key route; the
   mirror stores `auth`.
4. iOS check first, iPadOS detection, standalone by media query, copy about separate storage.
5. Permission requested synchronously in the click; `client.ts` prefetched on `toggle`; `'default'`
   and an asking timeout handled.
6. `role="switch"` with a stable name, one persistent `role="status"`, `aria-disabled`, focus kept.
7. "At most one ping per game"; the privacy line lists what is kept; per-path withdraw copy;
   `withdrawPath`, `withdrawRefused` and `withdrawLagSecs` in the schema; "would move" and
   "percentage points".
8. Send results mapped to `{ statusCode, hash8 }` before any log; a test that logs hold no URL.
9. Same-origin JSON through `body()`; 415 and the failed preflight pinned in `push.test.ts`.

**Product review, should fix:**

10. Accepted: IPv6 /64 buckets, a site-wide new-endpoint bucket, keyset pagination of targets.
    Rejected: ordering targets by `last_push_at` (pagination removes the need). Rejected: deleting
    rows on 400/403, because a VAPID mistake on our side answers 403 for every row and would wipe
    the table; those are counted and paged instead, and the 90-day sweep removes junk.
11. Accepted: 90-day sweep, `push:*` prune, the retirement procedure. Changed: `pushed_markets`
    keeps the 16 newest instead of pruning by `end_ts`, because `claimPush` does not know `end_ts`
    and 16 covers more close games than one night has.
12. Accepted: `pushsubscriptionchange` (best effort, through `/push/rotate`), reconcile on open,
    re-subscribe on a key change, 429 retry with pending teams, truncated team lists, own copy for
    429 and 503.
13. Accepted: one local confirmation notification after subscribing.
14. Accepted: register only on press, `showNotification` always inside `waitUntil`, a strict CSP
    header on `/sw.js`, the kill switch, no `connect-src` change.
15. Accepted: a brief line near `StateLine`/`WhoMoved`, an 8 px diamond with a contrast check,
    24 px link targets with names that stand alone, "in" and "back" on collected.
16. Accepted: users read "Team liquidity" only.
17. Accepted: "Play-money" in both push bodies.
18. Accepted: the ping state in the panel summary, the dry-is-not-silent note, a past game link.
    Rejected: an opt-in on days with no games, because the follow panel only exists when games
    are listed and a ping needs a game; the control appears with the next slate.
19. Accepted: "cannot receive pings", the "Allow notifications" hint, away-first titles, an https
    `VAPID_SUBJECT`.
20. Accepted: size before and after, the cached key, the same-origin statement.

**Checked by the funds review, unchanged:** `recycle` cannot be broken by the reserve; fan counting
(now with the guard swap, still a team wallet); bundle size; double-deposit protection.

## 18. Live on NBA (ET 2026-12-02 and 12-03)

Before the switch: a read-only simulation of the shipped deposit on that night's live NBA pools,
209 reads inside 0.40–0.60, 0 errors, at most 1,295,053 CU of the 1,400,000 limit. `FLAG_CLUTCH`
went on at 2026-12-03 01:16 UTC (`GET /api/v1/flags`, `true`, read again at 06:49 UTC). Then it
fired in 2 of the night's 11 games, and in 1 of 3 on ET 12-03. Every row ends `collected` in `GET /api/v1/games/{id}`
`.clutch`; links are Solana Explorer, devnet.

| Game                     | Fired (UTC), clock, score          | 10 mUSDC probe, before / after | Deposit                                                                                                                                             | Withdraw                                                                                                                                                                                                           | Collect, mUSDC back                                                                                                                                               | Final       |
| ------------------------ | ---------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| ORL@DAL, `nba-401910079` | 03:18:55, Q4 4:57, ORL 91 DAL 89   | 85 / 23 bps                    | [59ru5g7q…](https://explorer.solana.com/tx/59ru5g7qsz8DwdTHMqPcacWFBHnUgp5DnQpF6nCEw2BtkAHmN51DgW2EBBXvAPrLinor4xhqetJ13h8osLbz5K6m?cluster=devnet) | path `horn`, 03:36:34, at the final read, 22 s before the halt: [Woik5i1b…](https://explorer.solana.com/tx/Woik5i1b7PocZaSFnJe3TUpgyjKET1pHwPbB2gxUSKdTEk73Syp4QZHxd33pWjSGmWZCNaWBeAGHACtUtSrGLqt?cluster=devnet) | [2FVxwG1f…](https://explorer.solana.com/tx/2FVxwG1fz2wcvXVqhKy6YX9nvGXKfvm51fRgBeypCbRaPYBGxtYAGppheqSNK6fR6k9trzLnDCFyrTwdP8Z6TmWk?cluster=devnet), 791.118707   | ORL 104–96  |
| MIN@LAC, `nba-401910084` | 05:42:37, Q4 4:50, LAC 111 MIN 107 | 92 / 27 bps                    | [4xqoZv3R…](https://explorer.solana.com/tx/4xqoZv3RWsorKtbpDGHqogCL4bYmMZe5umCciNXYSWVYtieEghpBCYvh13KQ6Yiip1Vtyozdvn1NunRHRdGhBipj?cluster=devnet) | path `halt`, lag 0, 06:01:39, inside the halt transaction: [3aWw3xVd…](https://explorer.solana.com/tx/3aWw3xVdqpwdc7HgbhL1zcRbg9dH4bUB2RzuKy27oJhk3UphAMzKegvsdVdBWBvtYTBwJd7sgpduQitvvhghMo5h?cluster=devnet)     | [5o7j4MrD…](https://explorer.solana.com/tx/5o7j4MrDsfT2CyPUqr6mjBzCf7GUNHvqKeoHDmTAa6vRrnCATdRK7ks7yDV1BEM2NDjCodFvEq3HeKzgfGpmW5h5?cluster=devnet), 1,010.224289 | MIN 124–122 |
| WAS@MIA, `nba-401910086` | 02:43:46, Q4 4:46, WAS 105 MIA 102 | 220 / 28 bps                   | [4TZM3ENj…](https://explorer.solana.com/tx/4TZM3ENjs9Y4kmHxV86cupryZQishAvLn4Uqs8CS5i7qhxLB1aVQpRYX9gQZZM1Vxuvi6MnbEhbHBgCHt3GBAQLL?cluster=devnet) | path `halt`, lag 0, 03:06:50, inside the halt transaction: [M6eaBHyy…](https://explorer.solana.com/tx/M6eaBHyyrxQmf7dFpbZyAKeZ15AT6TGio1ggN8DqaYjBezks4TeCYHHMRbBqwLwd3GeeUiTEogxw5eTeSkikVd1?cluster=devnet)      | [2cyTjJxi…](https://explorer.solana.com/tx/2cyTjJxiSd1GUk6cyFd2eT3mkPKEWpRarKTgs4JZcRgPzFARr94LFknQYagfCwov9aVBLrpyX9hxiRaemx18XVAr?cluster=devnet), 551.65636    | MIA 125–121 |

The "Fired" time is the deposit's; the detector saw each game 9 to 10 s earlier. Each reserve spent
1,001 mUSDC (1,000 deposited, 1 in the guard swap), so 2,002 went in and 1,801.34 came back on
ET 12-02, and 3,003 in and 2,353.00 back over both nights. WAS@MIA cost the most: every swap while
its reserve sat in the pool was `horagon:bot` buying MIA as MIA came back (13 swaps, 736.22 mUSDC),
so the reserve came out holding more of the losing side.
`horagon:bot` trades the same pools, so part of the difference only moved between team wallets;
the game page says so. The two guard swaps show in `GET /api/v1/proof` as other-team swaps
(`otherTeam` 3 to 5). Nobody had switched pings on: 0 rows in `push_subscriptions`, so both
events had 0 push targets and sent 0 pings (WAS@MIA too: `clutch push` targets 0). `GET /api/v1/push/key` now answers 200.

What this answers from section 16 step 2: the deposit on an NBA pool, the `horn` withdraw, the
halt bundle and the collect all ran on devnet's runtime. Still not measured: a pool with an
outside LP.
