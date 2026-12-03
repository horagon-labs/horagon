# Deploy (devnet)

Play-money on devnet. No real value. No prizes.

Four pieces run in four places:

| Piece             | Where                                       | How it ships                                                                                                                                                                 |
| ----------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Program `horagon` | Solana devnet                               | `solana program deploy` where the Solana CLI runs, with the upgrade key `.keys/deployer.json`                                                                                |
| Web + API v1      | Vercel (project `horagon`, root `apps/web`) | `vercel deploy --prod` from the repo root of a clean tree (`.vercelignore` keeps keys and env files out). The Git integration is off: pushing `main` does not deploy the web |
| Keeper + watchdog | The VPS, user `horagon`, systemd user units | `bash ops/deploy-keeper.sh`, with `HORAGON_VPS` set to your SSH host alias                                                                                                   |
| Database          | Supabase Postgres                           | `pnpm --filter @horagon/db db:migrate`                                                                                                                                       |

## Keys

All keys are devnet-only Solana CLI keypair files in `.keys/` (git-ignored). Create the
missing ones with `solana-keygen new --no-bip39-passphrase -o .keys/<name>.json`. The
originals stay on your machine: a remote build host (`docs/dev-setup.md`, "Working on a remote
Linux host") gets a copy of the deployer only for the command that signs with it, removed when
that command ends. The attestor and the agent key are the exceptions: they live on the VPS, and
the agent key is generated there (below).

| File                       | Role                                                                                                                                   | Lives on                                            | Needs                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------ |
| `deployer.json`            | Admin: program upgrade authority, `initialize_config`, `update_config`, `withdraw_treasury`; `horagon-ops` admin commands sign with it | your machine                                        | ~3 SOL for the first deploy, then little                     |
| `attestor.json`            | Keeper signer: `create_game_market`, `halt`, `propose_result`; also the keeper wallet that claims the faucet and fills the treasury    | the VPS (`~/horagon/.keys/`) and nowhere else       | ≥ 0.2 SOL (below it, `sol-keeper` alerts)                    |
| `guardian.json`            | Guardian 1: `challenge`, `propose_result`, `halt`; `horagon-ops` guardian commands sign with it                                        | your machine                                        | ~0.05 SOL                                                    |
| `sponsor.json`             | Pays fees and token-account rent of player transactions                                                                                | Vercel env `SPONSOR_SECRET_KEY` (local: see below)  | 1–2 SOL, topped up by hand                                   |
| `agent.json`               | The reference agent (procedure J of `docs/runbook.md`): signs and pays its own swaps and claims; never the sponsor                     | the VPS (`~/horagon/.keys/`) and nowhere else       | ≥ 0.1 SOL (below it, `agent-sol` alerts)                     |
| `fleet-<name>.json` (five) | The agent fleet (procedure P of `docs/runbook.md`): each signs and pays its own swaps and claims; never the sponsor                    | the VPS (`~/.horagon-fleet/keys/`) and nowhere else | about 0.5 SOL each (devnet airdrop, or the operator by hand) |

Local runs only: instead of `SPONSOR_SECRET_KEY`, set `SPONSOR_KEYPAIR` to the **absolute**
path of the keypair file (for example `$PWD/.keys/sponsor.json` from the repo root). The web
server runs in `apps/web`, so a relative path is refused. When `SPONSOR_SECRET_KEY` is set it
wins and the file is not read. Vercel uses `SPONSOR_SECRET_KEY` only.

The Authority PDA pays the rent of every market (0.03538 SOL each; the keeper budgets 0.036):
fund it with `horagon-ops fund-authority <sol>` (signs with `deployer.json`, at most 10 SOL a
call). `sol-authority` alerts below 2 × max(n, 4) × 0.036 SOL, where n is the number of next
night's games still without a market: keep about 0.9 SOL there (two nights of 12 games).

`horagon-ops` below is `pnpm --filter @horagon/keeper ops`, run from the repo root with the
variables it needs exported (`docs/runbook.md`, "Before you start").

## One-time setup

1. **Supabase:** create a project; copy the transaction-pooler connection string (port
   6543) into `DATABASE_URL`; run `pnpm --filter @horagon/db db:migrate` from your machine.
2. **Program:** where the Solana toolchain runs (`docs/dev-setup.md`), run `anchor build`,
   `anchor keys sync` and `anchor build` as three separate commands, copy the program id into
   both sections of `Anchor.toml` and `declare_id!` in your checkout, then
   `solana program deploy target/deploy/horagon.so --program-id target/deploy/horagon-keypair.json --keypair .keys/deployer.json --url devnet`.
   Keep a copy of `target/deploy/horagon-keypair.json` as `.keys/horagon-program.json`. Copy
   `target/idl/horagon.json` to `packages/sdk/idl/horagon.json` and commit (the `program`
   workflow fails when they differ).
3. **Config:** `ATTESTOR_PUBKEY=<attestor pubkey> horagon-ops init-config --guardian <guardian pubkey> --window 900`
   (signs with `deployer.json`; `--window` is the dispute window in seconds, 60 to 604800), then
   mark the four keys as team wallets, left out of every metric:
   `horagon-ops team <deployer pubkey> <attestor pubkey> <guardian pubkey> <sponsor pubkey>`.
4. **Vercel:** `vercel link`, then `vercel deploy --prod` at the repo root (the Git integration is
   off, so a push never deploys); framework Next.js, root
   `apps/web`, install command `pnpm install --frozen-lockfile`, build command
   `pnpm --filter @horagon/sdk build && pnpm --filter @horagon/web build`. Set the
   "Shared" and "Web and API" variables of `.env.example`.
5. **VPS:** as `horagon`, check Node: `~/.local/bin/node --version` (22.x) and
   `corepack --version`. Ask root once for `loginctl enable-linger horagon`. Copy
   `.keys/attestor.json` to `~/horagon/.keys/` (`chmod 600`) and write
   `~/horagon/.env.keeper` from the "Shared" and "Keeper" parts of `.env.example`
   (`chmod 600`). Leave an optional variable commented out rather than empty: the keeper
   refuses an empty `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `HORAGON_RPC_BACKUP_URL`,
   `REPLAY_TAG`, `REPLAY_TIPOFF` or `SEED_*_USDC`. Auto-propose reads three more (below).
6. **Elo ratings:** `pnpm --filter @horagon/keeper elo:build` on your machine, then copy the
   file; the keeper does not start without it:

   ```bash
   ssh "$HORAGON_VPS" 'mkdir -p ~/horagon/apps/keeper/data'
   scp apps/keeper/data/elo.json "$HORAGON_VPS":horagon/apps/keeper/data/elo.json
   ```

## Auto-propose (the keeper's variables)

The keeper's attestor proposes each checked Final itself (`docs/runbook.md`, procedure K). It
reads these from `~/horagon/.env.keeper`; check them by name only, never by printing the file:

| Variable              | Default        | What it does                                                                                                                                           |
| --------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `HORAGON_PUBLIC_URL`  | unset          | The "Shared" variable: the https site of the evidence URI on chain, the same origin `horagon-ops propose` uses. Unset or unusable, auto-propose is off |
| `KEEPER_AUTO_PROPOSE` | `on`           | `on`, `dry` (pages what it would propose, sends and writes nothing) or `off`. A blank line keeps the default                                           |
| `BALLDONTLIE_API_KEY` | unset          | The second source's free-tier key, at least 8 characters, sent in a header only. Unset or blank: no second source, every proposal pages `CHECK`        |
| `TELEGRAM_BOT_TOKEN`  | unset          | With `TELEGRAM_CHAT_ID`, where the pages go. Without both, the keeper logs at start that auto-propose pages reach the journal only                     |
| `KEEPER_TIMINGS`      | (the defaults) | `secondSourceWaitSecs` (600): how long a silent second source is waited for before an unchecked proposal                                               |

Run the first night after the deploy that brings auto-propose with `KEEPER_AUTO_PROPOSE=dry`,
then `on`. Write the balldontlie key into `.env.keeper` on the VPS yourself, never in a chat, the
repository or a command line.

## Index reads (the keeper's variables)

The indexer and the ATA watch only read the chain, on a loop of their own, and the public devnet
endpoint can rate-limit those reads (`docs/runbook.md`, procedure L). They take an ordered list
of RPCs, read from `~/horagon/.env.keeper` like the variables above, each with its own pace; a
read that one fails (rate limit, auth, 5xx, timeout) goes to the next. The tick (halts,
proposals, finalizes, sync) keeps `HORAGON_RPC_URL`. In the order they are tried:

| Variable                         | Default | What it is                                                                                                                                   |
| -------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `HORAGON_INDEX_RPC_URL`          | unset   | First choice: an https devnet RPC of a dedicated provider, its key in the URL if it takes one there                                          |
| `HORAGON_INDEX_RPC_URL_2`        | unset   | Second choice: another provider's https devnet RPC, the same way                                                                             |
| `HORAGON_INDEX_FALLBACK_RPC_URL` | unset   | Third choice: an https devnet RPC whose key goes in a header, not in the URL                                                                 |
| `HORAGON_INDEX_FALLBACK_RPC_KEY` | unset   | The fallback's key, sent as its `x-api-key` header on every request. Ignored without `HORAGON_INDEX_FALLBACK_RPC_URL`                        |
| (`HORAGON_RPC_URL`)              |         | Always last (then `HORAGON_RPC_BACKUP_URL` when it passed its check): with none of the above set, index reads go through it alone, as before |

Unset or blank skips one. Each is cluster-checked at start (genesis hash); one that is not an
https URL, names mainnet, is on another cluster or does not answer is left out with
`rpc-index-down:<variable>`, never a reason to stop the keeper. Only the variable name and the
host are ever logged or paged: never the path, the query or the header, where the keys are. Write
the values into `.env.keeper` on the VPS yourself, never in a chat, the repository or a command
line, and check them by name only.

## Reference agent (once, before its first swap)

The agent is optional and off by default (`AGENT_ENABLED` unset). Before it ever trades:

1. **Key:** generate it on the VPS, never on a laptop, so the secret never leaves the VPS. In
   a login shell there (`ssh "$HORAGON_VPS"`), then print only its public key:

   ```bash
   umask 077; solana-keygen new --no-bip39-passphrase --silent -o ~/horagon/.keys/agent.json
   solana-keygen pubkey ~/horagon/.keys/agent.json
   ```

   Send that public key about 0.5 devnet SOL; it claims its mUSDC from the faucet every hour
   once it trades. A dry run claims nothing and plans against a notional balance (its spend cap),
   so an empty mUSDC wallet is fine for its first night.
2. **Disclosure:** add its public key to `docs/metrics-wallets.json` as a `team-burner` entry in a
   public commit (the pre-registered metric reads that file), and mark it a team wallet in the
   database: `horagon-ops team <agent pubkey>`. The agent checks the shipped copy of that file
   when it starts: without the entry it alerts `agent-unlisted`, logs
   `agent wallet is not listed as team-burner in docs/metrics-wallets.json` and exits 0, dry run
   or not.
3. **Variables:** add the "Reference agent" part of `.env.example` to `~/horagon/.env.keeper`, with
   `AGENT_ENABLED=1` and `AGENT_DRY_RUN=1` for the first run. A dry run is also the default: it
   trades only once the file says `AGENT_DRY_RUN=0`.
4. **Start** it by hand after a deploy (`docs/runbook.md`, procedure J), read its dry-run
   decisions, then set `AGENT_DRY_RUN=0` and restart it.

## Every deploy

The order is the keeper first, then the web, both from the same clean commit. The web's
"open until the final buzzer" copy is true only once the keeper halts a market on the first
Final read.

```bash
pnpm check
HORAGON_VPS=<your SSH host alias> bash ops/deploy-keeper.sh
```

Migrate before the keeper whenever the release adds a migration: `pnpm --filter @horagon/db
db:migrate` (additive, safe at any time, a game window included). A keeper that creates markets
under random ids stores each id in `market_id_reservations` (migration 0004) before it sends the
create, so a database without that table stops every create, the Practice process's included.

The script moves to the repo root, refuses a dirty tree, and ships `HEAD` as a tarball over
ssh to `~/horagon` (it never copies keys or `.env.keeper`). Then, in a login shell on the VPS,
it writes `~/horagon/REVISION`, runs `corepack pnpm install --frozen-lockfile` for the keeper,
the agent fleet and their dependencies, builds the SDK and then the agent kit (the fleet runs its
`dist`; a failed kit build is a warning and the keeper deploys anyway), copies the six units of
`ops/systemd` to `~/.config/systemd/user`, enables and starts `horagon-watchdog.timer`, enables
`horagon-keeper` and restarts it, restarts `horagon-practice` only if it was enabled by hand
("Practice" below), then prints its status. It never enables, starts or restarts
`horagon-agent` or `horagon-fleet`. A running agent keeps the previous revision, and the script
says so: restart it by hand (`systemctl --user restart horagon-agent`, procedure J of
`docs/runbook.md`) to run the new one, which also clears the markets its anomaly check stopped. A
stopped agent stays stopped. The fleet likewise (`systemctl --user restart horagon-fleet`,
procedure P).
Before it ships anything, the script runs `horagon-ops deploy-check` on the VPS and refuses
while a game is between tip-off - 60 min and its market's close, listing those games (a restart
there holds back buzzer halts); `--force` deploys anyway (`docs/runbook.md`, procedure G). Logs:
`ssh "$HORAGON_VPS" journalctl --user -u horagon-keeper -f -o cat`.

Then the web, from the same commit. The Git integration is off, so it ships only this way, and
the build gets no commit sha from Vercel: set `HORAGON_VERSION` to the first seven characters of that
commit's sha first, or `/api/v1/health` keeps reporting the previous value (or `dev` when unset), and
a version check passes on a stale value.

```bash
git rev-parse --short=7 HEAD  # set HORAGON_VERSION to this value in the Vercel production env
vercel deploy --prod          # from the repo root, same clean tree
curl -s https://www.horagon.xyz/api/v1/health
```

After a deploy whose keeper adds the `trades.bot_memo` column (migrate first:
`pnpm --filter @horagon/db db:migrate`), run `horagon-ops backfill-bot-memo` until it reports 0
left, so trades indexed before the column existed get their memo flag (`docs/runbook.md`, "Before
you start"). A deploy never restarts the agent.

The release with the open agent kit (`packages/agent-kit`, `docs/agents.md`) adds the
`trades.agent_name` column (migration 0005), and ships in this order. First the migration,
`pnpm --filter @horagon/db db:migrate`: the keeper's indexer and the API both name the column, so
neither may run against a database without it. Then the keeper (`ops/deploy-keeper.sh`), whose
indexer stores the `agent:<name>` memo of each swap. Then the web, whose API serves
`GET /api/v1/games/{id}/swaps` and `activity.outsideAgents`. No backfill: swaps indexed before the
keeper deploy carry no name.

## Clutch Window (the keeper's variables)

docs/clutch-window.md. The release needs migration 0006 first (`clutch_deposits`,
`push_subscriptions`, the push rate limits, `FLAG_CLUTCH`), then the keeper, then the web. In
`~/horagon/.env.keeper` on the VPS:

| Variable            | Default        | What it does                                                                                                                                                                                                                                                       |
| ------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CLUTCH_MODE`       | `off`          | `off`, `dry` (rows, logs and real pings with the no-deposit text; no transaction) or `on` (deposits). Detection also needs `horagon-ops flag on FLAG_CLUTCH`                                                                                                       |
| `KEEPER_CLUTCH`     | (the defaults) | JSON over `CLUTCH_DEFAULTS`, in single quotes, for rehearsals only. `maxMargin`, `maxClockSecs` and `depthProbeUsdc` are refused (the public copy quotes them). Out of bounds or unparsable: detection and pings off, page `clutch-config`; the watcher still runs |
| `VAPID_PUBLIC_KEY`  | unset          | The same value the web app serves. All three VAPID values or pings are off (page `push-off`); the reserve still works                                                                                                                                              |
| `VAPID_PRIVATE_KEY` | unset          | Keeper only, never in the web env or a log                                                                                                                                                                                                                         |
| `VAPID_SUBJECT`     | unset          | The site's https URL (Apple refuses a malformed subject)                                                                                                                                                                                                           |
| `ATTESTOR_PUBKEY`   | the loaded key | For `horagon-ops`: lets `status`, `clutch-check` and the watchdog's `clutch-invariant` read the reserve without loading the attestor key                                                                                                                           |

The reserve is paid from the attestor wallet (`ATTESTOR_KEYPAIR`, unchanged): 1,000 mUSDC plus a
1 mUSDC guard per deposit, only from what sits above the treasury top-up need, and never under
0.2 SOL. The watchdog timer runs the `clutch-invariant` check when its env has HORAGON_RPC_URL and
ATTESTOR_PUBKEY (or a loadable ATTESTOR_KEYPAIR); otherwise it prints that it skipped it.
`horagon-ops halt` bundles the withdraw only where ATTESTOR_KEYPAIR loads; elsewhere it halts and
prints the `clutch-withdraw` line (runbook F and N).

Rollout: deploy with `CLUTCH_MODE=dry`, `horagon-ops flag on FLAG_CLUTCH`, check
`horagon-ops clutch-check <gameId>` on a live game, then `CLUTCH_MODE=on` and restart.

## Practice (once, then every deploy)

The Practice process (R8, `horagon-practice`) runs beside the keeper on the VPS with the same
`.env.keeper`. No migration: `games.league` exists. Each step waits for the user's word.

1. Deploy the keeper between nights (the league split and the horn halt ship with it):
   `bash ops/deploy-keeper.sh`. It installs `horagon-practice.service` but does not enable it.
   A Practice market takes a random id stored before its create, like an NBA one (migration
   0004, above).
2. Add one line to `~/horagon/.env.keeper` on the VPS: `PRACTICE_SOURCE_URL=` and the public
   https URL of the repo's `tests/fixtures/replay` folder on main. The repo's address stays out
   of the code. `HORAGON_PUBLIC_URL` must be set too (auto-propose already needs it).
3. `systemctl --user enable --now horagon-practice`, then
   `journalctl --user -u horagon-practice -n 20 -o cat`: it logs `practice started` with 12
   recordings. From then on every keeper deploy restarts it.
4. Deploy the web (above): the `PRACTICE` plate, `/practice` and the strip on `/` ship with it.
5. `horagon-ops flag on FLAG_PRACTICE`: the next minute starts a run unless an NBA market is
   near; after it, runs follow 42 min apart at any hour, each market opening within 10 min of
   the last one's halt.
6. Watch the first run end to end (`horagon-ops status`, the `practice` heartbeat, the game
   page): create, live, the halt at the buzzer, the propose about 40 min after the start, the
   finalize once the dispute window has passed (900 s in `Config` today).
   When the first run is meant to prove a new create path (a release that changes how a market
   id is chosen, say) before an NBA night, it has to start before that night's first NBA create,
   which comes at tip-off - 60 min. A slot is skipped when an NBA window opens within 66 min of
   it, so on a day with afternoon games even a 20:00 UTC start can be skipped: turn the flag on
   in time for a run that ends before the first create, or skip the proof and check the first
   NBA create live instead (its `market_id_reservations` row, and no `market id taken` warning
   in the keeper journal).
7. Keep SOL in both wallets a run uses. The Authority PDA pays each run's market rent (about
   0.036 SOL, up to 35 runs a day, about 1.26 SOL): no run starts unless it still holds 2 NBA
   nights of markets after the run's own, so top it up with `horagon-ops fund-authority <sol>`
   if more runs are wanted (about 10.5 SOL for 12-08..12-15). That SOL comes from the admin
   wallet, `deployer.json` (the command's signer, at most 10 SOL a call: `fund-authority 10`,
   then `fund-authority 0.5` once the first has landed), never the attestor. The attestor pays
   the fees and, when missing, the Authority's ATAs at the halt (at most 0.155 SOL a day): no
   run starts under PRACTICE_SOL_FLOOR (1.0 SOL); keep it 1.5 SOL over that from the devnet
   faucet, 2.5 SOL or more on 12-08. Practice spends at most 1.24 SOL of it by 12-15, so about
   1.0 SOL stays for the NBA nights' fees and ATA rent.

## Agent fleet (once, before its first swap)

Five disclosed team agents on the agent kit (`docs/fleet-and-proof.md`; runbook, procedure P).
Every step waits for the user's word; the order matters, because a fleet wallet must be a listed
team wallet in a public commit before its first swap. No migration.

The listing is two files. `docs/metrics-wallets.json` lists each fleet key as a team wallet with
role `team-burner`: the roles there are only the pre-registered ones, because
`ops/prepush-check.sh` checks every change to that file with the pre-registration commit's own
`count-fans.mjs`, which rejects an unknown role, and the official count classes by pubkey anyway.
`docs/fleet-wallets.json` names which of those team wallets is which fleet agent; every pubkey in
it must be a team wallet of `docs/metrics-wallets.json` (`node scripts/check-fleet-wallets.mjs`).

Two copies of the listing matter, and the fleet checks both:

- the VPS copy, `~/horagon/docs/`: the fleet refuses to start, dry run included, until
  `docs/fleet-wallets.json` names every fleet key for its agent and every key it names is a team
  wallet of `docs/metrics-wallets.json`;
- the copy built into the public API (the web deploy): GET /agents publishes it as
  `fleetWallets`, and the fleet refuses to go live, and holds every agent at its hourly re-check,
  until it lists every fleet key. A fleet wallet the API does not know would be shown as an
  outside agent.

`ops/deploy-keeper.sh` refuses from tip-off - 60 min until the markets close, so the first
keeper deploy must land before that. The listing then reaches the VPS with
`ops/push-fleet-listing.sh`, which ships those two files and restarts nothing, so it is safe
inside the live window.

1. **Deploy** the web and the keeper from the same commit (above), before tip-off - 60 min. The
   keeper deploy installs the fleet, builds the kit and copies `horagon-fleet.service`; it starts
   nothing new.
2. **Keys**, on the VPS only, so no secret ever leaves it. In a login shell there:

   ```bash
   cd ~/horagon/apps/fleet && FLEET_HOME=~/.horagon-fleet corepack pnpm keygen
   ```

   It prints five `<name> <pubkey>` lines (public keys only) and writes the keys to
   `~/.horagon-fleet/keys/<name>.json` (mode 0600). Run again, it never overwrites a key and prints
   the same lines. Never copy a key off the VPS.
3. **Disclosure**, on your machine: append five entries to the END of
   `docs/metrics-wallets.json`, one per printed public key, in the printed order,
   `{ "pubkey": "<pubkey>", "role": "team-burner", "addedAt": "<YYYY-MM-DD, UTC>" }`; never change
   or remove an earlier entry, and never add a role. Name each key in `docs/fleet-wallets.json`,
   `{ "name": "<printed name>", "pubkey": "<pubkey>" }`, in the same order. Check the wallets file
   is append-only against the previous one, and the fleet file against it, then commit:

   ```bash
   git show HEAD:docs/metrics-wallets.json > /tmp/metrics-wallets.previous.json
   node scripts/count-fans.mjs --check-wallets --previous /tmp/metrics-wallets.previous.json
   node scripts/check-fleet-wallets.mjs
   ```

   This commit must be on main, public, before step 7. Optionally mark them in the database too:
   `horagon-ops team <pubkey> <pubkey> <pubkey> <pubkey> <pubkey>`. The five keys made on
   2026-12-02 are listed this way already.
4. **The VPS copy**: `bash ops/push-fleet-listing.sh`. It checks both files as HEAD holds them,
   ships them and prints how many team wallets and fleet agents the VPS copies now hold (five
   fleet agents). Any time, live window included.
5. **Variables**: `~/horagon/.env.fleet` on the VPS (`chmod 600`), with `FLEET_ENABLED=1` and no
   `FLEET_LIVE` line for the dry run:

   | Variable                | Default                          | What it does                                                                                           |
   | ----------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------ |
   | `FLEET_ENABLED`         | unset                            | `1` to run at all; otherwise it logs `fleet disabled` and exits                                        |
   | `FLEET_LIVE`            | unset                            | `1` to send; otherwise every agent is a dry run                                                        |
   | `FLEET_HOME`            | `~/.horagon-fleet`               | keys/, ledgers, locks and the STOP file                                                                |
   | `FLEET_RPC_URL`         | `https://api.devnet.solana.com`  | the fleet's own devnet RPC: the public default or a separate key, never the keeper's `HORAGON_RPC_URL` |
   | `FLEET_API_URL`         | `https://www.horagon.xyz/api/v1` | the public API                                                                                         |
   | `FLEET_AGENTS`          | all five                         | a comma list, to run a subset                                                                          |
   | `FLEET_MARKET_GAP_SECS` | `180`                            | one fleet swap per market per this many seconds (180 or more)                                          |
   | `FLEET_VERBOSE`         | unset                            | `1` keeps the kit's routine skip lines in the log                                                      |

   The fleet never shares the keeper's RPC: during live games the keeper needs its provider's
   budget for halts, proposals and finals.
6. **Dry run** through at least one live game: `systemctl --user start horagon-fleet`, then
   `journalctl --user -u horagon-fleet -f -o cat`. The start funds the wallets (devnet airdrop for
   SOL, the app's faucet for mUSDC); if the airdrop refuses, the operator funds them by hand
   (runbook, procedure P). Look for each agent's calls ending `[dry run: not sent]`, the `held`
   lines, and the summary's RSS under 200 MB.
7. **The API copy**: run the gate on the listing commit and deploy the web from it (the keeper
   needs no second deploy: step 4 already put the files on the VPS). Then check
   `curl -s https://www.horagon.xyz/api/v1/agents` lists the five keys under `fleetWallets`.
8. **Live**: add `FLEET_LIVE=1` to `.env.fleet`, then `systemctl --user restart horagon-fleet`. It
   refuses, with one line, while the public API lacks a fleet key. Watch the first swaps on
   `/agent` and on a game page, named as a Horagon agent, and compare `horagon:bot`'s swap count
   with the night before (runbook, procedure P). Then update the README's "Agent fleet" status row
   and switch its fleet paragraph to the present tense.
9. **Kill switch**: `touch ~/.horagon-fleet/STOP` holds every agent at the next tick;
   `systemctl --user stop horagon-fleet` ends the process.

On the night the fleet is first deployed, steps 1 and 2 must land before tip-off - 60 min; steps
3 to 6 can follow inside the live window, and steps 7 and 8 the next day, after the dry run.
