# Clutch Window

Status: design spec, written 2026-12-02 (UTC) for branch `r-clutch` (from `main` b70f44f). It is
the source of truth for the build. A builder who must deviate updates the section of this file
that their lane owns (section 13) in the same commit, and says why.

## 1. What it is

A pm-AMM pool thins out as the game ends: liquidity is `L_eff = L0 * sqrt(T - t)`, so it is at its
thinnest exactly when fans watch most. The Clutch Window is new work for this hackathon week. It
uses one late-game detector in the keeper, and when a game gets close late, two things happen:

1. **Clutch reserve.** The keeper adds 1,000 mUSDC of team liquidity to that game's winner pool,
   once per market. The pool is then deeper for the last minutes. The reserve leaves the pool in
   the same transaction as the halt, and later collects what it is owed.
2. **Web Push.** Every browser that opted in and follows either team gets one notification for
   that game: "MEM 101 · PHI 99 · Q4 3:12", "The pool just got deeper; open until our first read
   of the final.", which opens `/game/<id>`.

The game page and `GET /api/v1/games/{id}` show the event: the clock when it fired, the amount,
the measured depth before and after, and the deposit and withdraw signatures. The copy calls it
team liquidity that is never counted as a fan.

Out of scope: a separate "clutch-window market" (the `kind 2` that `docs/metrics.md` mentions as a
possibility). No new market is created, so the metric rules are unchanged. There is no program
change and no deploy here: the build ships behind `CLUTCH_MODE` (keeper) and `FLAG_CLUTCH` (an
existing flag that nothing uses yet).

## 2. Facts read from the code

These facts shape the design. Each one was read from the file named.

| Fact | Where |
| --- | --- |
| `halt` withdraws **only the Authority PDA's** shares (`lp_shares(lp_position, market, authority)`), requires `status == Open` and Authority shares > 0, then sets `Halted`. An outside LP's share stays in the pool, and the code comment says so. | `programs/horagon/src/lib.rs` `halt` |
| `deposit_liquidity(amount)` is permissionless: accounts are `signer (w,s), market (w), collateral_mint, vault (w), user_collateral (w), lp_position (w) = ["lp", market, signer], system_program, token_program`. The signer pays the LpPosition rent. | `packages/sdk/vendor/pm-amm/src/idl/pm_amm.json` |
| A later deposit adds `L_eff += amount / max(cX, cY)` at the current price, and mints shares in proportion to the L added. The vault covers the larger side; the smaller side's surplus is owed to the LP (`LpPosition.excess_yes/no`). The price does not move. | vendored `math.ts` `simulateLpDeposit`; IDL `LpPosition`, `Market.unclaimed_excess_*` |
| `withdraw_liquidity(shares_to_burn: u128)` pays **YES and NO tokens**, never mUSDC: `signer (w,s), market (w), collateral_mint, yes_mint (w), no_mint (w), lp_position (w), user_yes (w), user_no (w), token_program`. Withdrawing all shares closes the LpPosition and auto-claims residuals; a later `claim_lp_residuals` then fails 3012. | IDL; `docs/spikes.md` S1 notes |
| With no shares left, swaps fail 6004 `InsufficientLiquidity`. At or after `end_ts`, swaps fail 6002 `MarketExpired`, and accrual has released every reserve to LPs as residuals. | `docs/spikes.md` S1; SDK `quoteSwap`, `rescaleReserves` |
| `redeem_pair(amount)` burns `amount` YES + `amount` NO for `amount` mUSDC at any time. `claim_winnings` (after resolve) burns all YES and NO the signer holds and pays the winning side 1:1 (the amount argument is ignored). `claim_lp_residuals` (signer not writable) pays pending residuals as YES/NO. | SDK `pm-amm/ix.ts`; `lib.rs` `recycle` |
| `LpPosition` layout: discriminator 8, `owner` 32, `market` 32, `shares` u128 at offset 72, `collateral_deposited` u64, two u128 checkpoints, `bump`, `excess_yes` u64, `excess_no` u64 (145 bytes). Horagon passes the raw 128-bit `shares` to `withdraw_liquidity` unchanged. | IDL; `lib.rs` `LP_SHARES_OFFSET` |
| Every keeper halt goes through `Keeper.halt` (`apps/keeper/src/tick.ts`); a person's halt goes through `horagon-ops halt` (`apps/keeper/src/ops/cli.ts` `halt`). Both send `program.ix.halt(...)` = [Authority YES ATA, Authority NO ATA, halt]. | grep `ix.halt(` |
| The planner never halts at or after `end_ts` for Final/horn/feed-silent; `postponed` and `not-started` can come later. | `apps/keeper/src/planner.ts` `haltRule` |
| The tick runs every 5 s and is strictly sequential (one `PeriodicLoop`, halts first). ESPN is read every 15 s. `TxSender.send` can wait up to 90 s (`MAX_WAIT_MS`) on an attempt that may still land. | `loop.ts`, `tick.ts`, `executor.ts` |
| The keeper wallet **is** the attestor. It claims the faucet every hour and moves mUSDC to the treasury up to the next 36 h of seeds + 20%; what is left stays in its mUSDC ATA. | `treasury.ts` `treasuryTick` |
| The indexer flags `externalLp` for any top-level `deposit_liquidity` whose user is not the Authority, and pages about it. It records swaps, redeems and claims; withdraws and residual claims are ignored. | `indexer.ts` `decodeTransaction` |
| The attestor `H6kz…5jgx` is already in `docs/metrics-wallets.json` `teamWallets`, and fan counting counts swaps only. | `docs/metrics-wallets.json`, `docs/metrics.md` |
| The web already has "clutch time" (`lib/chrono/clutch.ts`: Q4 ≤ 2:00 or OT, price 10–90%, the face dims). That is a display rule; this feature is the "Clutch Window" and its code says `clutch-reserve` / `push`, so the two never share a name. | `apps/web/lib/chrono/clutch.ts` |
| Followed teams live only in `localStorage` (`horagon.follows.v1`, `lib/follows.ts`); codes match `/^[A-Z]{2,5}$/`, at most 30. | `lib/follows.ts`, `lib/me.ts` |
| `/` must not load zod and is gated at 200,000 B; `/game/[id]` must not load zod, lightweight-charts or CrownPanel. | `apps/web/scripts/lib/budget.mjs` |
| Pages get a nonce CSP from `proxy.ts`; `script-src` uses `'strict-dynamic'`, and there is no `worker-src`. | `apps/web/lib/csp.ts`, `proxy.ts` |

## 3. The detector

Pure function `clutchFires(input) -> ClutchTrigger | null` in `apps/keeper/src/clutch/detector.ts`
(the keeper lane owns it; `planner.ts` is not changed). It fires for a game when **all** of these
hold at the tick's `now`:

| # | Condition | Default | Config key |
| --- | --- | --- | --- |
| 1 | League is NBA and the market is the winner market (kind 0). | `['NBA']` | `leagues` |
| 2 | Feed `status === 'live'` and the feed read is fresh: `now - feedSeenAt <= 30`. | 30 s | `feedFreshSecs` |
| 3 | `(period === 4 && minClock <= clockSecs <= maxClock)` or `(period >= 5 && minClock <= clockSecs <= maxClock)`. `clockSecs` null or 0 never fires (between periods, the horn). | max 300, min 60 | `maxClockSecs`, `minClockSecs` |
| 4 | `abs(homeScore - awayScore) <= maxMargin`. | 6 | `maxMargin` |
| 5 | The GameMarket read this tick is `open`, and the planner planned no halt for this game this tick. | | |
| 6 | `now <= chain.endTs - endGuardSecs`. | 180 s | `endGuardSecs` |
| 7 | No `clutch_deposits` row exists for this market (once per market, for ever). | | |
| 8 | `CLUTCH_MODE` is `on` or `dry`, and `FLAG_CLUTCH` reads on this tick (a failed flag read counts as off). | `off` | env |

Deviation from the brief, and why: the brief says "clock <= 5:00". This spec adds a lower bound of
1:00 (`minClockSecs`). In the last game minute the halt can be seconds away. A deposit then adds
risk (it could land after a halt, section 6.4) and gives almost nothing: the reserve would be
withdrawn moments later. A keeper that restarts at Q4 0:40 therefore does not fire.

Configuration: `CLUTCH_MODE=off|dry|on` (default `off`), and `KEEPER_CLUTCH`, a JSON object read
like `KEEPER_TIMINGS` (zod `strictObject`, every field optional) over `CLUTCH_DEFAULTS`:

```ts
// packages/sdk/src/clutch.ts (shared: the web copy quotes the same numbers)
export const CLUTCH_DEFAULTS = {
  amountUsdc: 1_000,      // whole mUSDC deposited by the reserve
  maxClockSecs: 300,      // Q4 5:00
  minClockSecs: 60,       // never in the last minute
  maxMargin: 6,
  endGuardSecs: 180,      // not within 3 min of end_ts
  feedFreshSecs: 30,
  depthProbeUsdc: 10,     // the fixed swap the depth measure quotes
} as const
```

Overrides are for tests and rehearsals. The web copy quotes the defaults (6 points, 5 minutes),
so a production override must keep the copy true. `config.test.ts` checks that an override
outside sane bounds (amount 1 to 10,000; margin 0 to 20; clocks 0 to 720) is refused.

`dry` mode records the row (state `skipped`, `skip_reason 'dry-run'`), logs and sends the pushes
with the no-deposit text. It never sends a transaction.

## 4. The reserve deposit

### 4.1 Who and from where

- The LP is the **attestor key** the keeper already holds (`cfg.attestor`). There is no new key.
  `lp_wallet` is stored on each row.
- The money comes from the attestor's mUSDC ATA (`getAssociatedTokenAddressSync(mint, attestor)`),
  the same wallet `treasuryTick` fills hourly from the faucet. `treasury.ts` is **not** changed:
  seeds keep priority over the reserve. The reserve runs on whatever the wallet holds after the
  hourly top-up.
- No faucet claim on demand: the faucet is limited to one claim per wallet per hour, and the
  hourly claim already uses it.

### 4.2 Order of steps (`apps/keeper/src/clutch/reserve.ts` `depositReserve`)

1. **Balances.** Read the attestor's mUSDC balance and SOL. If mUSDC is under `amount`, or SOL is
   under `KEEPER_MIN_LAMPORTS` (treasury.ts), insert the row as `skipped` with `skip_reason
   'balance'` or `'sol'`, log `clutch skipped`, and send alert `clutch-skipped:<gameId>`. Pushes
   still go out, with the no-deposit text. A balance that cannot be read counts as not fired this
   tick: no row is written, and the detector asks again on the next tick.
2. **Depth before.** Fetch the pm-AMM `Market` account at `confirmed`, decode it (`decodeMarket`
   then `toPoolState`), and keep the pool and `t0 = now`.
3. **Reserve the row.** `INSERT ... ON CONFLICT (market) DO NOTHING RETURNING market` with state
   `pending`, the trigger (period, clock, score), `amount` and `sent_at = now()`. No row returned
   means another tick or process got there first: stop. The row is written **before** the send,
   so a crash after sending can never lead to a second deposit.
4. **Send** on a dedicated `TxSender` (`clutchSender`: same connections and payer, `maxAttempts:
   3`, the new `maxWaitMs: 20_000`, `priorityMicroLamports: priority.normal`). The instructions
   are:
   - `createAssociatedTokenAccountIdempotentInstruction(attestor, attestorUsdcAta, attestor, mint)`;
   - `buildDepositLiquidityIx({ signer: attestor, market, collateralMint, amount })` (new, section
     8.2).

   Compute 400,000 CU. A Surfpool run or the first devnet deposit measures the real number, and
   the measured figure replaces 400,000 here.

   `isDone`: the attestor's LpPosition `["lp", market, attestor]` exists with `shares > 0`.
5. **Record.** On success, set state `active`, `deposit_sig` (null when `alreadyDone`, then
   recovered in step 7), `deposited_at`, and `shares` (decimal string of the raw u128, read back
   from the LpPosition). Log ops `clutch-deposit`, and send alert `clutch:<gameId>` with the
   amount, the clock and the impact.
6. **Depth after.** Read the `Market` again (up to 3 reads, 1 s apart, until `total_lp_shares`
   has grown). Compute `depthOf(before, t1)` and `depthOf(after, t1)`, where `t1` is the time of
   the after-read, so both sides are compared at the same instant (section 8.3). Store
   `impact_before_bps`, `impact_after_bps`, `l_eff_before`, `l_eff_after`, `price_at_deposit`
   and `depth_at`. If no read shows the deposit, the depth stays null, which the page shows as
   "not measured".
7. **Signature recovery** (watcher, every tick, for `active` rows with `deposit_sig` null): take
   the oldest of `getSignaturesForAddress(lpPositionPda, { limit: 10 })`. The first transaction
   that touches that PDA is the deposit that created it.

### 4.3 Failure handling

- `ProgramFailure`: state `failed`, `error` = `errorSummary(err).message` (redacted). Send alert
  `clutch-failed:<gameId>`. Never retried: once per market.
- `UnresolvedAttempt`, or "gave up after N attempts": the row stays `pending`. The watcher
  decides it (section 6.1): if the LpPosition appears, the row becomes `active`. If it is still
  absent 180 s after `sent_at` (past any blockhash's life), the row becomes `failed`.
- A deposit is the **last** action of a tick, and its sender gives up after 20 s, not 90 s. A
  slow deposit can therefore hold the next tick, and its halts, by about 20 s at most, once per
  game, at a game clock of 1:00 or more (detector condition 3).

### 4.4 Idempotency across restarts

The primary key `clutch_deposits.market` and the insert-before-send make a second deposit
impossible: any row, in any state, stops the detector. A `pending` row left by a crash is settled
by the watcher from chain state, never by sending again.

## 5. Halt paths: the reserve leaves in the halt transaction

**Invariant.** Once a market is halted, no liquidity that lets trading continue may remain. A
halt that leaves the reserve's shares in the pool would leave a reserve-only pool that still
trades. So every halt path withdraws the reserve's shares **in the same transaction as, and
before,** the Horagon `halt` instruction, whenever the reserve holds shares.

### 5.1 The shared builder

`apps/keeper/src/clutch/halt-bundle.ts`:

```ts
export interface ReserveShares { lp: PublicKey; shares: bigint /* raw u128 */ }

/** [reserve YES ATA, reserve NO ATA, withdraw_liquidity(all reserve shares), then program.ix.halt(...)]. */
export function haltInstructions(p: {
  program: HoragonProgram
  signer: PublicKey          // attestor or guardian
  payer: PublicKey
  marketId: bigint
  reserve: ReserveShares | null
}): TransactionInstruction[]

/** Reads ["lp", market, lp] at `confirmed`: raw shares, or 0n when absent or closed. Throws on an RPC failure. */
export async function reserveShares(conn: Connection, market: PublicKey, lp: PublicKey): Promise<bigint>
```

Order inside the transaction: compute budget (2), `createAssociatedTokenAccountIdempotent` for
the reserve's YES and NO ATAs (payer = fee payer, owner = reserve LP), `withdraw_liquidity` signed
by the reserve LP, then the Authority's YES and NO ATAs and `halt`, exactly as `program.ix.halt`
returns them. Size: about 900 of 1,232 bytes with 20 static keys and no lookup table. A unit test
serializes it with a dummy blockhash and asserts it is ≤ 1,232 bytes. Compute: 1,400,000 (the
current `HEAVY_IX_COMPUTE_UNITS`, the per-transaction maximum). `tests/integration` (lead, on
Surfpool) measures halt + withdraw together.

### 5.2 Every halt path (file:function)

| # | Path | Signer | What changes |
| --- | --- | --- | --- |
| H1 | `apps/keeper/src/tick.ts` `Keeper.halt`: every planner rule (`final-before-end`, `horn`, `postponed`, `not-started`, `feed-silent`) | attestor | Before building, if the tick's clutch map (section 6) holds a `pending` or `active` row for this market **and** `now < chain.endTs`, read `reserveShares`. With shares > 0, use `haltInstructions` with the reserve; the attestor is both payer and LP, so there is no extra signer. If the read throws, fall back to the row's stored `shares` when the row is `active`; otherwise halt without the reserve and send alert `clutch-unread:<gameId>`. After `end_ts`, swaps are already impossible on chain, so the halt never bundles; the watcher collects. On success, also set the row to `withdrawn` (`withdraw_sig` = the halt signature, `withdraw_path 'halt'`). |
| H2 | `apps/keeper/src/practice/round.ts` `practiceKeeper`, through the same `Keeper.halt` | attestor | Nothing: PRACTICE games never get a row (detector condition 1), so `Keeper.halt` finds none. A test pins this. |
| H3 | `apps/keeper/src/ops/cli.ts` `halt` (`horagon-ops halt <gameId>`) | guardian (`.keys/guardian.json` or `--keypair`) | Look up the row (`getClutch`) and read `reserveShares(market, row.lpWallet)`. With shares > 0: if `ATTESTOR_KEYPAIR` is set and loads, and its public key equals `row.lpWallet`, send `haltInstructions` with `signers: [attestor]` (the guardian pays and signs the halt; the attestor signs the withdraw), and mark the row `withdrawn` (`withdraw_path 'cli'`). Otherwise print `The clutch reserve still holds liquidity in <gameId>; the keeper withdraws it within one tick (5 s).`, halt without it, and log ops `clutch-unbundled`. The halt is never refused: a halt by hand is the emergency tool. |
| H4 | Any halt from outside this repo (a guardian key on another machine, a hand-built transaction) | guardian | Cannot be bundled. The watcher (6.1, case W2) withdraws on the next tick. |
| — | `tests/integration/program.test.ts` | test keys | Test only; not a production path. |

`watchdog.ts`, the agent and the API never halt (grep `ix.halt(`).

### 5.3 A halt is never blocked by the reserve

If the bundled transaction fails with any `ProgramFailure` other than Horagon `BadStatus`
(`BadStatus` means the market is already halted, and the existing `isDone` covers it), `Keeper.halt`
does the following in the same action:

1. it sends the plain `program.ix.halt(...)` at once (today's behaviour);
2. it sends the reserve withdraw alone (watcher W2);
3. it sends alert `clutch-halt-split:<gameId>`.

The halt always wins over the bundle. The cost: if step 2 fails too, the reserve keeps the pool
open until a later watcher tick withdraws it, and the alert repeats every tick
(`clutch-stuck:<gameId>`) until it does.

`isDone` of the bundle stays as it is (the GameMarket read is no longer `open`). If someone else halted first, the
bundle reverts as a whole (BadStatus on `halt`), the reserve stays, and the watcher withdraws it
within a tick.

## 6. The watcher and the collector

`apps/keeper/src/clutch/watcher.ts`, `ClutchService.watch(states, now)`. It runs **every tick,
whatever `CLUTCH_MODE` and `FLAG_CLUTCH` say**, because safety paths are never gated: in
`Keeper.tick`, right after the halt actions and drift syncs, before the other actions. It loads
every row in `pending | active | withdrawn` (partial index), and reads every reserve LpPosition
and every pm-AMM `Market` of those rows in one `getMultipleAccountsInfo` per 100 keys.

### 6.1 Cases

| Case | Seen on chain | Action |
| --- | --- | --- |
| W1 | row `pending`, LpPosition has shares | Set `active`, read `shares`, recover the signature (4.2 step 7). |
| W1b | row `pending`, no LpPosition, `now - sent_at > 180` | Set `failed` (`error 'deposit never landed'`). |
| W2 | row `active` or `pending`, shares > 0, and (GameMarket not `open`, or `now >= end_ts`) | Send `[reserve YES/NO ATA idempotent, withdraw_liquidity(shares)]` at `priority.halt`, with `isDone` = LpPosition absent. On success: `withdrawn`, `withdraw_path 'watcher'`. Alert `clutch-withdrawn-late:<gameId>` when the GameMarket was halted (the bundle was missed). At or after `end_ts`, a pm-AMM refusal (any `ProgramFailure`) sets `withdraw_refused = true` and is not retried: trading is closed on chain anyway, and 6.2 collects. |
| W3 | row `active`, LpPosition absent | Someone withdrew it (a bundle whose DB write failed, or the CLI). Set `withdrawn`, and take `withdraw_sig` from the newest `getSignaturesForAddress(lpPositionPda, { limit: 10 })`. |
| W4 | row `active`, GameMarket `open`, before `end_ts` | Nothing: the reserve is doing its job. |

A read that fails skips the watcher for this tick (the next tick reads again), and 12 failed
ticks in a row page `clutch-watch-failing` through the existing `FailureStreak`.

### 6.2 What the reserve collects, and when

Read from the pm-AMM instructions:

1. **At withdraw** (the halt bundle or W2), the reserve receives YES and NO tokens: its share of
   the pool, its residuals and its entry excess. The LpPosition closes, and its rent returns to
   the attestor.
2. **Right after a withdraw, before resolution:** `redeem_pair(min(yes, no))` turns the matched
   part back into mUSDC at once (the watcher, next tick, once per row; `redeem_sig`). This is
   valid at any time.
3. **After `finalize`** (pm-AMM `market.resolved`):
   - if the LpPosition still exists (the 1.9% of games still in play at `end_ts`, or a withdraw
     refused after `end_ts`), send `claim_lp_residuals`;
   - then, if the reserve holds any YES or NO, send `claim_winnings` in the same transaction
     (`[ATA idempotent x3, claim_lp_residuals?, claim_winnings]`, 1,400,000 CU). It burns
     everything and pays the winning side.

   On success the row becomes `collected`, with `collect_sig`. If `claim_lp_residuals` fails 6011
   `NoResidualsToClaim`, the collector retries once without it.
4. `collected_usdc` = the redeemed amount + the winning tokens claimed. Both are exact by the
   instructions' rules: `redeem_pair` pays `amount`, and `claim_winnings` pays 1:1. The page
   shows it, so the reserve's cost is public (pm-AMM LPs lose value to informed flow by design).

Horagon's own `recycle` is untouched. It handles the Authority's tokens, and the reserve's tokens
sit in the attestor's ATAs, apart from them.

### 6.3 Where it runs in a tick

```
tick(): observe -> readChain -> plan
  -> halts (bundled, H1)
  -> clutch.watch(states, now)            // W1..W3, then redeem/collect: one tx per row at most
  -> drift syncs, finalize, recycle, propose, create, drafts, alerts (unchanged)
  -> clutch.detect(states, now, haltedIds) // detector, deposit, push enqueue (last)
```

`KeeperDeps` gets an optional `clutch?: ClutchService`. `main.ts` always builds it for the main
keeper; the Practice keeper never gets one.

### 6.4 The remaining race, stated plainly

The deposit transaction cannot check the Horagon status atomically: pm-AMM deposits are
permissionless, and the program has no "assert Open" instruction. So a guardian halt landing
between the keeper's status read and its deposit leaves a reserve-only pool that trades until
the next tick's W2, about 5 s plus a send. The same holds for a deposit that lands late after
`UnresolvedAttempt` (W1 picks it up while `pending`, then W2).

The window is bounded by one tick, it needs a halt by hand at Q4 1:00 to 5:00, and each case
pages. Closing it fully needs a program change: a Horagon `deposit_reserve` that CPIs
`deposit_liquidity` only while `Open`. That is a follow-up, not part of this build, because it
needs a deploy.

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
	"deposit_sig" text,
	"deposited_at" timestamp with time zone,
	"price_at_deposit" double precision,
	"l_eff_before" double precision,
	"l_eff_after" double precision,
	"impact_before_bps" integer,
	"impact_after_bps" integer,
	"depth_at" timestamp with time zone,
	"withdraw_sig" text,
	"withdraw_path" text,
	"withdrawn_at" timestamp with time zone,
	"withdraw_refused" boolean DEFAULT false NOT NULL,
	"redeem_sig" text,
	"collect_sig" text,
	"collected_usdc" bigint,
	"collected_at" timestamp with time zone,
	"push_targets" integer,
	"push_sent" integer,
	"push_gone" integer,
	"error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clutch_deposits_state_check" CHECK ("state" in ('pending','active','withdrawn','collected','skipped','failed')),
	CONSTRAINT "clutch_deposits_skip_check" CHECK (("state" = 'skipped') = ("skip_reason" is not null)),
	CONSTRAINT "clutch_deposits_skip_reason_check" CHECK ("skip_reason" is null or "skip_reason" in ('balance','sol','dry-run')),
	CONSTRAINT "clutch_deposits_withdraw_path_check" CHECK ("withdraw_path" is null or "withdraw_path" in ('halt','cli','watcher')),
	CONSTRAINT "clutch_deposits_trigger_check" CHECK ("period" >= 4 and "clock_secs" >= 0 and "amount" >= 0),
	CONSTRAINT "clutch_deposits_shares_check" CHECK ("shares" is null or "shares" ~ '^[0-9]{1,39}$'),
	CONSTRAINT "clutch_deposits_withdrawn_check" CHECK ("state" not in ('withdrawn','collected') or "withdrawn_at" is not null or "withdraw_refused")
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
	CONSTRAINT "push_subscriptions_pushed_check" CHECK (cardinality("pushed_markets") <= 32)
);
--> statement-breakpoint
ALTER TABLE "clutch_deposits" ADD CONSTRAINT "clutch_deposits_market_markets_pubkey_fk" FOREIGN KEY ("market") REFERENCES "public"."markets"("pubkey") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clutch_deposits" ADD CONSTRAINT "clutch_deposits_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clutch_deposits_game_idx" ON "clutch_deposits" USING btree ("game_id");--> statement-breakpoint
CREATE INDEX "clutch_deposits_open_idx" ON "clutch_deposits" USING btree ("state") WHERE "clutch_deposits"."state" in ('pending','active','withdrawn');--> statement-breakpoint
CREATE INDEX "push_subscriptions_teams_idx" ON "push_subscriptions" USING gin ("teams");
```

Drizzle (`packages/db/src/schema.ts`, after `flags`), with the same names:

```ts
export const clutchDeposits = pgTable(
  'clutch_deposits',
  {
    /** The pm-AMM market: one row per market, written before the deposit is sent (once, ever). */
    market: text('market').primaryKey().references(() => markets.pubkey),
    gameId: text('game_id').notNull().references(() => games.id),
    /** pending | active | withdrawn | collected | skipped | failed */
    state: text('state').notNull(),
    /** balance | sol | dry-run; set exactly when state = skipped. */
    skipReason: text('skip_reason'),
    /** The reserve LP: the attestor's public key. */
    lpWallet: text('lp_wallet').notNull(),
    detectedAt: ts('detected_at').notNull().defaultNow(),
    period: smallint('period').notNull(),
    clockSecs: integer('clock_secs').notNull(),
    homeScore: integer('home_score').notNull(),
    awayScore: integer('away_score').notNull(),
    /** Raw mUSDC (6 decimals) asked to deposit. */
    amount: raw('amount').notNull(),
    /** LpPosition.shares, the raw u128, as a decimal string. */
    shares: text('shares'),
    sentAt: ts('sent_at'),
    depositSig: text('deposit_sig'),
    depositedAt: ts('deposited_at'),
    priceAtDeposit: doublePrecision('price_at_deposit'),
    lEffBefore: doublePrecision('l_eff_before'),
    lEffAfter: doublePrecision('l_eff_after'),
    /** The larger of the two sides' price impact of a 10 mUSDC buy, in bps of probability. */
    impactBeforeBps: integer('impact_before_bps'),
    impactAfterBps: integer('impact_after_bps'),
    depthAt: ts('depth_at'),
    withdrawSig: text('withdraw_sig'),
    /** halt | cli | watcher */
    withdrawPath: text('withdraw_path'),
    withdrawnAt: ts('withdrawn_at'),
    withdrawRefused: boolean('withdraw_refused').notNull().default(false),
    redeemSig: text('redeem_sig'),
    collectSig: text('collect_sig'),
    collectedUsdc: raw('collected_usdc'),
    collectedAt: ts('collected_at'),
    pushTargets: integer('push_targets'),
    pushSent: integer('push_sent'),
    pushGone: integer('push_gone'),
    /** Last failure, redacted (errorSummary). */
    error: text('error'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('clutch_deposits_game_idx').on(t.gameId),
    index('clutch_deposits_open_idx')
      .on(t.state)
      .where(sql`${t.state} in ('pending','active','withdrawn')`),
    check('clutch_deposits_state_check', sql`...as above...`),
    // ... the other checks, as above
  ],
)

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: serial('id').primaryKey(),
    /** The push service URL: a capability; never logged (log the hash's first 8 chars). */
    endpoint: text('endpoint').notNull(),
    /** sha256(endpoint), hex: the lookup key. */
    endpointHash: text('endpoint_hash').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    teams: text('teams').array().notNull(),
    /** Markets already pushed to this subscription, newest last, at most 32 (claimed before sending). */
    pushedMarkets: text('pushed_markets').array().notNull().default(sql`'{}'::text[]`),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    lastPushAt: ts('last_push_at'),
  },
  (t) => [index('push_subscriptions_teams_idx').using('gin', t.teams), /* checks as above */],
)
```

No IP, wallet, user agent or name is stored anywhere. The rate limits use the existing
`rate_limits` bucket keys with the salted IP hash, as the faucet does (section 9).

Queries: new file `packages/db/src/clutch.ts`, exported from `index.ts`.

| Function | SQL shape |
| --- | --- |
| `reserveClutch(db, row): Promise<boolean>` | insert ... on conflict (market) do nothing returning market |
| `getClutch(db, market)` / `clutchForMarkets(db, markets[])` | by primary key / `market in (...)` |
| `openClutches(db)` | `state in ('pending','active','withdrawn')` (partial index) |
| `updateClutch(db, market, patch)` | sets `updated_at = now()` |
| `upsertPushSubscription(db, s)` | insert ... on conflict (endpoint_hash) do update set p256dh, auth, teams, updated_at |
| `updatePushTeams(db, endpointHash, auth, teams): Promise<boolean>` | `where endpoint_hash = $1 and auth = $2` |
| `deletePushSubscription(db, endpointHash, auth): Promise<boolean>` | the same predicate |
| `countPushSubscriptions(db)` | for the 50,000-row cap |
| `pushTargets(db, teams[], market, limit = 5000)` | `teams && $teams and not ($market = any(pushed_markets))` |
| `claimPush(db, id, market): Promise<boolean>` | `update ... set pushed_markets = (array_append(pushed_markets, $m))[greatest(1, cardinality(pushed_markets) - 30):], last_push_at = now() where id = $1 and not ($m = any(pushed_markets)) returning id`. At most once per market per subscription. |
| `deletePushById(db, id)` | after a 404/410 |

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
export const PushEndpointSchema = z.url().max(1024).refine(isPushServiceUrl, 'not a known push service')
const PushTeamsSchema = z.array(TeamCodeSchema).min(1).max(30)
  .transform((t) => [...new Set(t)])

export const PushSubscribeRequestSchema = z.strictObject({
  endpoint: PushEndpointSchema, keys: PushKeysSchema, teams: PushTeamsSchema,
})
export const PushTeamsRequestSchema = z.strictObject({
  endpoint: PushEndpointSchema, auth: PushKeysSchema.shape.auth, teams: PushTeamsSchema,
})
export const PushUnsubscribeRequestSchema = z.strictObject({
  endpoint: PushEndpointSchema, auth: PushKeysSchema.shape.auth,
})
export const PushKeyResponseSchema = z.object({
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{86,88}$/),  // VAPID public key, base64url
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
  lpWallet: PubkeySchema,
  depositSig: SignatureSchema.nullable(),
  depositedAt: UnixSecondsSchema.nullable(),
  /** Measured, never guessed: null when the after-read never showed the deposit. */
  depth: z.object({
    probeUsdc: AmountSchema,              // "10"
    impactBeforeBps: z.number().int().nonnegative(),
    impactAfterBps: z.number().int().nonnegative(),
    measuredAt: UnixSecondsSchema,
  }).nullable(),
  withdrawSig: SignatureSchema.nullable(),
  withdrawnAt: UnixSecondsSchema.nullable(),
  collectSig: SignatureSchema.nullable(),
  collectedUsdc: AmountSchema.nullable(),
})

export const GameDetailSchema = GameSchema.extend({
  rules, resolutions, activity,                     // unchanged
  /** The Clutch Window on the winner market; null when none fired; absent on older builds. */
  clutch: ClutchEventSchema.nullable().optional(),
})
```

Mapping rules (`packages/api/src/views.ts` `toClutch`): a `pending` row maps to `null` (nothing is
known yet). Every other state maps as named. `depth` is non-null only when both impacts and
`depth_at` are set. `amountUsdc` uses `formatAmount`.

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

`test/pm-amm/lp.test.ts` compares each builder byte for byte with the vendored Anchor builder, as
`ix.test.ts` does.

### 8.3 The depth measure (`packages/sdk/src/math/depth.ts`, new)

```ts
export interface Depth { lEff: number; impactYesBps: number; impactNoBps: number; impactBps: number }
/** Price impact of buying `probeUsdc` of each side at `now`, from on-chain pool state; null when the pool cannot quote. */
export function depthOf(pool: PoolState, now: number, probeRaw = 10_000_000n): Depth | null
```

It calls `quoteSwap` with `usdcToYes` and `usdcToNo` at `now` (fee included: what a fan pays),
and returns `impactBps = max(yes, no)`. A `HoragonError` (closed, halted, too large) returns null.
The before and after measures are taken at the same `now` (4.2 step 6), so time decay is not
mistaken for the deposit's effect. Tests use a pool from the S1 fixture, deposit simulated with
`simulateLpDeposit`, and check four things:

- the impact after < before;
- the price is unchanged (within 1e-9);
- the impact scales about as `1 / L_eff`;
- the result is null on a halted pool.

## 9. API

### 9.1 `GET /api/v1/games/{id}`

`app.ts` reads `clutchForMarkets(db, [winner.pubkey])` in the existing `Promise.all`, and
`toGameDetail` gets a `clutch` argument. The `activity` tallies and `moves` are unchanged: the
reserve never swaps. The rules get one line, only when a clutch row exists and is not
`skipped`/`failed`:

> Clutch reserve: when a game is within 6 points with 5 minutes or less left in Q4 or overtime,
> the team may add liquidity once, to keep the pool deep. It leaves the pool in the same
> transaction as the halt, and it is never counted as a fan.

### 9.2 Push routes (`packages/api/src/push.ts`, new, registered from `app.ts`)

All are under `/api/v1/push/*`:

- **Flag gate:** `requireFlags('FLAG_CLUTCH')` (404 problem+json while off).
- **VAPID gate:** without `VAPID_PUBLIC_KEY` the routes answer 404 `NOT_FOUND` ("Pings are not set
  up on this server").
- **Headers:** `cache-control: no-store`; same-origin only (no CORS widening; the global cors
  middleware stays GET-only).
- **Body limit:** 4 KB for `/push/*`.

| Route | Request | 200 | Errors |
| --- | --- | --- | --- |
| `GET /push/key` | – | `PushKeyResponseSchema` (`deps.vapidPublicKey`) | 404 |
| `POST /push/subscribe` | `PushSubscribeRequestSchema` | `PushStateResponseSchema` | 400, 413, 429, 503 `PUSH_FULL` when 50,000 rows exist and this endpoint is new |
| `POST /push/teams` | `PushTeamsRequestSchema` | `PushStateResponseSchema` | 404 when no row matches endpoint hash + auth |
| `POST /push/unsubscribe` | `PushUnsubscribeRequestSchema` | `PushRemovedResponseSchema` | – (idempotent: `removed:false`) |

- **Rate limits** (`rateLimitTake`, refunded on a server-side failure like the faucet): 20 per
  hour per `push:ip:<hashIp(ip, ipSalt)>` and 10 per hour per `push:e:<endpointHash>`, 429 with
  `retry-after`. The raw IP is never stored or logged; the hash exists only as a bucket key in
  `rate_limits`, as the faucet's does.
- **Auth for change and delete:** the stored `auth` secret must match, compared in constant time
  over sha256 digests. A subscribe for a known endpoint replaces the keys and teams: the endpoint
  is an unguessable capability, and a replaced key only makes pushes unreadable to whoever
  replaced it.
- **Logging:** never the endpoint or the keys; `endpointHash.slice(0, 8)` only.
- **Config:** `ApiDeps.vapidPublicKey?: string` from `VAPID_PUBLIC_KEY` (`packages/api/src/config.ts`),
  checked against the base64url pattern at load. The private key never reaches the API.

## 10. The push sender (keeper)

`apps/keeper/src/clutch/push.ts`, using `web-push` (exact pin, for example `3.6.7`, plus
`@types/web-push`; `osv-scanner` must stay clean).

- **Config:** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (an `https:` URL or
  `mailto:`, set by the lead; no person's address in the repo). If any is unset, push is off: one
  `log.warn('push off: VAPID not set')` at start and one `push-off` alert, and the reserve still
  works. Keys are never logged.
- **Fan-out:** `PushQueue` holds an in-memory queue with concurrency 4. `detect` only
  **enqueues** `{ market, gameId, teams: [away, home], text }`. The tick never awaits a push. On
  SIGTERM, `main.ts` gives the queue 5 s to drain, then stops.
- **Per job:** `pushTargets(db, teams, market)` returns up to 5,000 rows. For each row:
  1. re-check `isPushServiceUrl(endpoint)` (skip and delete if it fails);
  2. `claimPush(id, market)`, skipping the row if already claimed;
  3. `webpush.sendNotification({ endpoint, keys }, payload, { TTL: 300, urgency: 'high', topic,
     timeout: 10_000, vapidDetails })`.

  The topic is `c` plus the first 31 characters of the market pubkey. TTL is 300 s because a ping
  more than 5 min old is noise.
- **Results:**
  - 201/202 counts as sent;
  - 404/410 deletes the subscription and counts as gone;
  - 413/400 is logged and not retried;
  - 429/5xx/timeout is logged and not retried, because each subscription gets at most one push
    per market.

  The totals go into `push_targets`, `push_sent` and `push_gone` on the row, and into ops line
  `clutch-push`.
- **Payload** (JSON, under 300 bytes), built by `clutchPushText` in `apps/keeper/src/clutch/text.ts`:

  ```json
  { "v": 1, "title": "MEM 101 · PHI 99 · Q4 3:12",
    "body": "The pool just got deeper; open until our first read of the final.",
    "path": "/game/nba-401910007", "tag": "clutch:nba-401910007" }
  ```

  - The title is away team, away score, home team, home score, then the clock as `Q4 3:12`,
    `OT 2:01` or `2OT 0:59` (the web's `periodLabel` rule).
  - When no deposit was made (`skipped`, `failed`, or `dry`), the body is "A close finish; open
    until our first read of the final."
  - The phrase "open until our first read of the final" matches `OPEN_UNTIL_FINAL` in the web
    copy, so the promise is the same everywhere.

## 11. Web

The premium-product-ui standard applies. The product's metaphor is the dial and its Tape. The
reserve is drawn as **a mark on the Tape at the moment it entered**. It is never a fan tick and
never a needle move, because it moved no price.

### 11.1 Opt-in control (follow panel on `/`)

Where: inside the existing `<details data-follow>` in `components/chrono/board-view.tsx`, under
the chip `<fieldset>`. `BoardView` gets a `pingSlot?: ReactNode` prop, and `tonight-board.tsx`
passes `<PingToggle follows={follows} />`. `board-view.tsx` itself imports no push code.

`components/chrono/ping-toggle.tsx` (client) is tiny. It imports only `lib/push/state.ts` (pure)
at first load, and `lib/push/client.ts` (registration, subscribe, API calls, guards written by
hand, no zod) through `import()` on the first press. Before any press it calls
`fetch(API_BASE + '/push/key')` once, with no zod, only when the `<details>` opens (the `toggle`
event). That way `/` makes no extra request on first paint, and a 404 hides the control
entirely.

| State | Shown (exact copy) |
| --- | --- |
| feature off (`/push/key` 404) or check not yet made | nothing |
| unsupported (no `serviceWorker`, `PushManager` or `Notification`) | muted line: "This browser cannot send pings." |
| iOS, not installed (`navigator.standalone` is not `true` on iPhone/iPad) | muted line: "On iPhone, add Horagon to your Home Screen, then turn pings on here." |
| no follows | disabled button "Ping me when a followed game gets close", then the line "Follow a team first." (`aria-describedby`) |
| off | button `aria-pressed="false"`: "Ping me when a followed game gets close" |
| asking | button disabled, `role="status"`: "Waiting for your browser…" |
| saving | "Saving…" |
| on | button `aria-pressed="true"`: "Pings on · MEM, PHI", then a small text button "Turn off" |
| denied (`Notification.permission === 'denied'`) | "Pings are blocked for Horagon in this browser's site settings." |
| error | "Pings could not be turned on. Try again." with a "Try again" button |

Under the button, always while the control shows, there are two muted 12 px lines:

- "One ping per game, when a team you follow is within 6 points with 5 minutes or less to play."
- "No account and no email. Horagon keeps only this browser's push address and the teams you
  follow."

The numbers come from `CLUTCH_DEFAULTS` through `lib/push/copy.ts`, never typed by hand.

Behaviour:

- Turning on: `Notification.requestPermission()` runs **only** from the click. Then
  `navigator.serviceWorker.register('/sw.js', { scope: '/' })`, then `pushManager.subscribe({
  userVisibleOnly: true, applicationServerKey })`, then `POST /push/subscribe` with
  `meTeams(follows)`. A local mirror `horagon.push.v1 = { endpoint }` remembers it, while
  `getSubscription()` stays the truth.
- A follow change while on: `POST /push/teams`, debounced 1 s. Removing the last follow calls
  unsubscribe.
- Turning off: `POST /push/unsubscribe`, then `subscription.unsubscribe()`.

Tap targets are at least 44 px (`min-h-11`), as the chips are. There is no animation, apart from
the existing `motion-safe` press scale.

### 11.2 Service worker (`apps/web/public/sw.js`, plain JS, about 40 lines)

- `push`: parse the JSON payload. Accept it only when `v === 1` and `path` matches
  `^/game/[a-z]{2,8}-[A-Za-z0-9]{1,16}$`; otherwise use `/`. Then `showNotification(title, {
  body, tag, renotify: false, icon: '/icons/192', badge: '/icons/192', data: { path } })`. A
  missing or broken payload shows "Horagon" / "A followed game is close." Untrusted text is used
  only as notification text, never as HTML or a URL.
- `notificationclick`: close it, focus an open window on the same path if there is one, otherwise
  `clients.openWindow(new URL(path, self.location.origin))`. Always same-origin.
- No `fetch` handler and no caching, so the worker changes nothing about how pages load.
- Serving: exclude `sw\.js` in the `proxy.ts` matcher. `next.config.ts` `headers()` gives
  `/sw.js` the headers `Cache-Control: no-cache` and `Content-Type: application/javascript;
  charset=utf-8`. `lib/csp.ts` adds `['worker-src', "'self'"]`, because `'strict-dynamic'` in
  `script-src` must not decide the worker. `csp.test.ts` pins both.

### 11.3 The clutch marker on the game page

- **Data:** `lib/api-lean-game.ts` adds `clutch: optional(nullable(object<ClutchEvent>(...)))`,
  and `test/api-lean-game.test.ts` adds captures with each state plus every one-field break.
- **Model:** `lib/chrono/clutch-reserve.ts` (pure) does `clutchView(event, game) -> { lines,
  links, mark } | null`, and returns null for `dry-run` and `pending`.
- **Words** under the dial (`components/chrono/clutch-line.tsx`, no hooks, server-renderable),
  placed in `game-screen.tsx` right after `<AgentLine>`. Mono 12 px muted, as the agent line is:

  | State | Line 1 | Line 2 |
  | --- | --- | --- |
  | active | "Clutch reserve · Q4 4:51 · 1,000 mUSDC of team liquidity, never counted as a fan" | "A 10 mUSDC buy moved the price up to 2.4 pts before it, 0.9 after. It leaves the pool with the halt." |
  | withdrawn | same line 1 | "A 10 mUSDC buy moved the price up to 2.4 pts before it, 0.9 after. Withdrawn with the halt." |
  | collected | same line 1 | "… Back to the team wallet: 812.40 mUSDC." |
  | depth null | same line 1 | "Depth not measured." plus the active/withdrawn/collected ending |
  | skipped (balance, sol) | "Clutch window · Q4 4:51 · no reserve this time: the team wallet was short." | – |
  | failed | "Clutch window · Q4 4:51 · the reserve deposit did not land." | – |

  - Points are `bps / 100` with one decimal.
  - The clock and units are glued with U+00A0 (`glue()`).
  - The score is not repeated (the scorebug shows it).
  - Links in the line: "Deposit tx" and "Withdraw tx" through `explorerTx`, as plain `<a>`s,
    each shown only when its signature exists.
- **Tape mark:** one mark at `depositedAt` on the still Tape and on the chart. It is a 6 px
  diamond in `brass-700` outline, at the plot's foot beside the move ticks, distinct by **shape**
  from the agent, fan and other bars. The Tape legend adds "◆ Team liquidity" as a `Glyph`
  (`clutch` added to `public/glyphs.svg`), never a font character. On the chart, the mark is a
  `TapeMarker` in the existing marker list (no new chart code path). The mark has no motion; with
  reduced motion it is identical. The plot stays `aria-hidden`, and the words above carry the
  meaning.
- **Resolution card** (`components/chrono/resolution-card.tsx`): a row "Clutch reserve" with
  links "Deposit", "Withdraw" and "Collect" (explorer), after the halt link. `/verify` gets
  nothing new: the brief says "/verify **or** the game page", and the game page carries it.

### 11.4 Budgets

- `/` gains only `ping-toggle.tsx` + `lib/push/state.ts`, an estimated 1.5 kB gzip.
  `lib/push/client.ts` is a separate chunk loaded on press.
- `/game/[id]` gains `clutch-line.tsx` + `clutch-reserve.ts` + the guard, an estimated 1.5 kB.
- `node apps/web/scripts/size.mjs` after `pnpm build` must stay at or under 200,000 / 240,000 /
  900,000 B, with no zod on `/` or `/game/[id]`.
- A test in `first-load-graph.test.ts` pins that `lib/push/client` is reachable only through
  `import()`.

## 12. Indexer and metrics impact

- **Reserve deposits are not swaps.** The indexer never makes trade rows from
  `deposit_liquidity`.
- **`externalLp`:** the reserve's deposit would set it today (user ≠ Authority). Change:
  `indexOnce` gets `reserveLp: PublicKey` (from `main.ts`: `cfg.attestor.publicKey`); a deposit
  whose user equals `reserveLp` does not set `externalLp` and does not page. Any other depositor
  still does. Test in `indexer` tests.
- **Withdraw, residual claims, redeem, claim:** withdraws and `claim_lp_residuals` are already
  ignored. The reserve's `redeem_pair` and `claim_winnings` go into `redeems_claims` under the
  attestor's wallet, like any wallet's: per-wallet data only, read by `/positions/{wallet}` and
  the agent's own claims, never by a fan count.
- **Fan counting** (`scripts/count-fans.mjs`, `docs/metrics.md`) counts swaps only; the reserve
  sends none. The attestor is already a team wallet in `docs/metrics-wallets.json`, so no append
  is needed, and the file is not touched. `docs/metrics.md` is not touched.
- **Activity** (`activity.ts`, `moves`): unchanged, because no swap means no tick and no tally.
  The reference agent sizes swaps against pool depth up to its per-swap and per-game caps
  (`agent/decide.ts`). In a deeper pool it may spend more per move, still inside its caps. Its
  activity stays classed as the agent.
- **Price points:** the deposit does not move the price (8.3 test). `liveMarket` liquidity rises,
  and `GET /markets/{pubkey}` `liquidityUsdc` honestly shows the deeper pool.

## 13. Work split

### 13.1 Foundation (one builder, first, then commit)

| Owns | Content |
| --- | --- |
| `packages/db/src/schema.ts`, `packages/db/src/clutch.ts`, `packages/db/src/index.ts`, `packages/db/migrations/0006_clutch_window.sql`, `packages/db/migrations/meta/*` | Section 7 |
| `packages/db/test/clutch.test.ts` | Section 14 |
| `packages/sdk/src/clutch.ts`, `packages/sdk/src/schemas.ts`, `packages/sdk/src/pm-amm/lp.ts`, `packages/sdk/src/pm-amm/index.ts`, `packages/sdk/src/math/depth.ts`, `packages/sdk/src/math/index.ts`, `packages/sdk/src/index.ts` (exports) | Section 8 |
| `packages/sdk/test/pm-amm/lp.test.ts`, `packages/sdk/test/math/depth.test.ts`, `packages/sdk/test/clutch-schemas.test.ts` | Section 14 |
| `packages/api/src/push.ts`, `packages/api/src/app.ts`, `packages/api/src/views.ts`, `packages/api/src/deps.ts`, `packages/api/src/config.ts` | Section 9 |
| `packages/api/test/push.test.ts`, `packages/api/test/clutch-detail.test.ts` | Section 14 |
| `.env.example` | `CLUTCH_MODE`, `KEEPER_CLUTCH`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (keeper only, never Vercel), `VAPID_SUBJECT`; empty values |

Gate: `pnpm --filter @horagon/db test`, `pnpm --filter @horagon/sdk test`, `pnpm --filter
@horagon/api test`, typecheck of all three, and biome. After that commit, the two lanes start in
parallel from it.

### 13.2 Keeper lane

It owns the following and nothing else:

- `apps/keeper/src/clutch/*` (new: `config.ts`, `detector.ts`, `reserve.ts`, `halt-bundle.ts`,
  `watcher.ts`, `collect.ts`, `push.ts`, `text.ts`, `service.ts`);
- `apps/keeper/src/tick.ts`, `main.ts`, `config.ts`, `executor.ts` (`maxWaitMs` option, default
  90,000, no behaviour change), `indexer.ts`, `ops/cli.ts`;
- `apps/keeper/package.json`, `pnpm-lock.yaml` (the only lane that adds a dependency);
- `apps/keeper/test/clutch-*.test.ts`, plus edits to `tick.test.ts`, the indexer tests,
  `executor.test.ts` and `config.test.ts`;
- `docs/runbook.md` (alert rows `clutch`, `clutch-skipped`, `clutch-failed`, `clutch-halt-split`,
  `clutch-stuck`, `clutch-unread`, `clutch-withdrawn-late`, `clutch-watch-failing`, `push-off`;
  a procedure "N. Clutch Window"; "F. Halt by hand" notes the reserve);
- `docs/security.md` (the attestor can deposit and withdraw its own pm-AMM LP; the push SSRF
  allowlist; VAPID key placement);
- sections 3–6 and 10 of this file.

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
@horagon/web test`, typecheck, `pnpm build`, then `node apps/web/scripts/size.mjs`, plus
screenshots at 390, 768 and 1440 of every state in 11.1 and 11.3 (light only).

There is no shared file between the two lanes. If either needs a foundation change, it asks the
lead, who makes it on top.

## 14. Tests to write (vitest, test-first)

**db** (`packages/db/test/clutch.test.ts`, PGlite):

- the migration applies;
- `reserveClutch` returns true once and false for the same market;
- every CHECK refuses a bad row (state, skip pair, shares pattern, withdrawn without
  `withdrawn_at`);
- `openClutches` uses only the three states;
- push upsert replaces by `endpoint_hash`; teams update and delete need the matching `auth`;
- `pushTargets` matches either team, and skips claimed markets;
- `claimPush` is true once per market, and keeps at most 32 entries (31 newest + this one);
- the GIN index exists.

**sdk:**

- `lp.test.ts`: byte-for-byte equality with the vendored Anchor builders for deposit, withdraw
  (u128 at 2^64 + 1 and at 2^128 − 1) and claim_lp_residuals; `decodeLpPosition` on a built
  buffer; refuses a short or wrong-discriminator account.
- `depth.test.ts`: as in 8.3.
- `clutch-schemas.test.ts`:
  - `isPushServiceUrl` accepts the five hosts;
  - it refuses `http:`, `https://fcm.googleapis.com:8443/`, `https://user@fcm.googleapis.com/`,
    `https://127.0.0.1/`, `https://evil.com/fcm.googleapis.com`, `https://fcm.googleapis.com.evil.com/`
    and an endpoint over 1,024 characters;
  - team codes are deduped; more than 30 is refused;
  - `ClutchEventSchema` round-trips.

**api:**

- `push.test.ts`:
  - 404 with the flag off, and with no VAPID key;
  - key route answers;
  - subscribe 200, then teams 200, then unsubscribe `removed:true`, then `removed:false`;
  - wrong auth gives 404;
  - unknown push host gives 400;
  - extra field gives 400 (strict);
  - body over 4 KB gives 413;
  - the 21st request in an hour gives 429 with `retry-after`;
  - 50,000 rows give 503 for a new endpoint;
  - logs never contain the endpoint (pino destination capture);
  - `no-store`.
- `clutch-detail.test.ts`:
  - `clutch` is null with no row, null for `pending`, and each state maps;
  - activity tallies are unchanged by a row;
  - the rule line appears only for a live or past reserve.

**keeper:**

- `clutch-detector.test.ts`: a table of conditions 1–8, at the edges: clock 300/301/60/59/0/null,
  margin 6/7, OT, end guard, stale feed, halted this tick, existing row, flag read failure, mode
  off/dry/on, PRACTICE.
- `clutch-reserve.test.ts`, with a fake chain extending `chain-fixtures.ts` with LpPosition and
  pm-AMM Market accounts:
  - insert-before-send;
  - a second tick never sends;
  - balance short gives `skipped` with no send;
  - balance unread gives no row;
  - `ProgramFailure` gives `failed`;
  - `UnresolvedAttempt` stays `pending`, then W1 or W1b;
  - depth stored with after < before;
  - the after-read lagging 3 times leaves depth null.
- `clutch-halt-bundle.test.ts`:
  - instruction order (ATA, ATA, withdraw, ATA, ATA, halt) and signers;
  - serialized size ≤ 1,232;
  - no reserve gives exactly today's `program.ix.halt`;
  - after `end_ts`, no bundle.
- `tick.test.ts` additions:
  - every `HaltRule` with an active reserve sends the bundle and marks `withdrawn` (H1);
  - a bundle `ProgramFailure` sends the plain halt and then the withdraw (5.3);
  - a halt with no row is byte-identical to today;
  - the Practice keeper never reads clutch rows (H2).
- `clutch-cli-halt.test.ts` (H3): with the attestor key, a bundle signed by guardian + attestor;
  without it, a plain halt, the printed line and the ops line; the halt is never refused.
- `clutch-watcher.test.ts`: W1, W1b, W2 (halted elsewhere; at `end_ts`; refused after `end_ts`),
  W3, redeem once, collect after resolve (with and without LpPosition; the 6011 retry),
  `collected_usdc` arithmetic, and running with `CLUTCH_MODE=off` and the flag off.
- `clutch-push.test.ts`:
  - payload text for a deposit and for no deposit, and OT/2OT clocks;
  - at most one send per subscription per market across two enqueues and a restart (DB claim);
  - 404/410 deletes; 429/500 is not retried;
  - a non-allowlisted endpoint in the DB is never fetched;
  - VAPID unset turns push off while the reserve still runs;
  - the tick does not await the queue.
- `executor.test.ts`: `maxWaitMs` gives up at 20 s; the default is unchanged.
- Indexer: a reserve deposit does not set `externalLp`; a stranger's deposit still does.
- `config.test.ts`: `KEEPER_CLUTCH` bounds; `CLUTCH_MODE` values.

**web:**

- `ping-toggle.test.tsx`: every state row of 11.1 (mocked `navigator`, `Notification`, `fetch`),
  permission asked only on click, debounced teams update, unsubscribe on the last unfollow.
- `push-sw.test.ts`: loads `public/sw.js` in a fake `self`; a bad path falls back to `/`; a
  foreign origin is never opened.
- `clutch-line.test.tsx`: exact copy per state, NBSP glue, links only when signatures exist,
  dry-run renders nothing.
- `chrono-tape.test.tsx`: the diamond mark at the slot of `depositedAt`, and the legend entry
  only when a mark exists.
- `api-lean-game.test.ts`: captures.
- `csp.test.ts`: `worker-src 'self'`.
- The first-load graph test.
- `retired-claims.test.ts` and the copy tests stay green: none of the banned words, and no
  exclamation marks.

## 15. Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| A halt leaves the reserve in the pool (trading continues) | Bundled withdraw before `halt` in H1 and H3; W2 every tick for H4; `clutch-withdrawn-late` and `clutch-stuck` pages; tests per halt rule |
| The reserve blocks or delays a halt | 5.3 split (the plain halt goes first); deposits are the last action, on a 20 s sender; no deposit in the last game minute |
| A guardian halt races a deposit, or a late-landing deposit (6.4) | Bounded to one tick by W1/W2, and paged; the program-level fix is listed as a follow-up |
| A double deposit | PK on market plus insert-before-send; the watcher settles `pending` from the chain, never by resending |
| The wallet is short at the moment of truth | `skipped` row + page + honest copy; treasury seeds keep priority |
| The withdraw is refused after `end_ts` | Trading is closed on chain anyway; collected through `claim_lp_residuals` + `claim_winnings` after finalize |
| The reserve loses play money to informed late flow (deeper pool, faster feeds than ESPN) | Capped at 1,000 mUSDC once per game; the horn rule (R8) and the Final halt are unchanged; `collected_usdc` is shown publicly |
| Indexer pages `externalLp` for our own reserve | `reserveLp` exemption, tested |
| SSRF: the keeper POSTs to stored endpoints | Push-host allowlist in zod (API) **and** before every send (keeper); https only, no port, no userinfo |
| Push spam or abuse of the routes | Once per market per subscription (DB claim); IP and endpoint buckets; 4 KB bodies; 50,000-row cap; strict schemas |
| Privacy | No IP, wallet or user agent stored; endpoint never logged; delete by `auth` secret; 404/410 rows deleted; copy says what is kept |
| Bundle size on `/` | Push client behind `import()`; key read only when the panel opens; size gate run by the web lane |
| A CSP blocks the service worker | `worker-src 'self'`; `/sw.js` outside the proxy matcher; e2e registration check in the lane's screenshot run |
| iOS Web Push needs the app installed | A state of its own with instructions; the manifest already has `display: standalone` |
| A notification shows a stale clock | TTL 300 s; the text says "open until our first read of the final", never a promise about the price |
| Two features both called "clutch" | Code names `clutch-reserve` / `push`; the existing `lib/chrono/clutch.ts` is untouched |
| CU or transaction size of the bundle | Size test at or under 1,232 bytes; 1.4M CU; the lead measures on Surfpool before turning `CLUTCH_MODE=on` |

## 16. Turning it on (lead, after the user approves)

1. Merge the three commits (foundation, keeper, web). Run the full gate.
2. Generate VAPID keys locally: `npx web-push generate-vapid-keys`. The user puts the private key
   only in the keeper env on the VPS, and the public key in both Vercel and the keeper env.
3. Run migration 0006 against production (the user's approval is needed).
4. Measure on Surfpool: deposit, halt bundle, watcher withdraw, redeem and collect. Record the CU
   figures in sections 4.2 and 5.1.
5. Start with `CLUTCH_MODE=dry` and `FLAG_CLUTCH` on for one night. Check the rows, the pushes and
   the copy.
6. Switch to `CLUTCH_MODE=on`.
