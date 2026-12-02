# Security

Play-money on devnet. No real value. No prizes. Horagon refuses mainnet everywhere: an RPC URL
containing "mainnet" or a mainnet genesis hash stops it. The keeper checks both before any other
RPC or database work at start-up, and `horagon-ops` before every command that signs. The API
refuses a mainnet URL when it reads its environment, and the sponsor signs nothing until the
RPC's genesis hash has shown it is not mainnet (`packages/api/src/sponsor/submit.ts`).

## Assets

- The treasury (the Authority PDA's mUSDC ATA) and the Authority's SOL.
- The sponsor's SOL.
- The attestor's SOL and mUSDC: it is also the keeper wallet that fills the treasury.
- The reference agent's SOL and mUSDC: a capped balance, spent only on its own swaps.
- Correct resolutions: a market pays the side that won the real game.
- The keys in `.keys/`, on the VPS and in Vercel.

## Keys and what each can do

| Key                          | Can                                                                                                                                  | Cannot                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| Admin (`deployer.json`)      | upgrade the program, `initialize_config`, `update_config` (attestor, guardians, dispute window, creation pause), `withdraw_treasury` | —                                                       |
| Attestor (keeper, VPS)       | create markets, `halt`, `propose_result` (automatic: a Final held 60 s, from `end_ts`, checked against balldontlie)                  | challenge, finalize early, withdraw, change config      |
| Guardian 1 (`guardian.json`) | `challenge` when paged, `propose_result` by hand (a held result, after a challenge, or with auto-propose off), `halt`                | create markets, finalize early, withdraw, change config |
| Sponsor (Vercel)             | pay fees and ATA rent of allow-listed transactions                                                                                   | sign anything else (see `packages/api/src/sponsor`)     |
| Reference agent (VPS)        | sign and pay for its own swaps (each with the `horagon:bot` memo) and faucet claims                                                  | sign as the sponsor; anything a player's wallet cannot  |

`finalize` and `recycle` need no key: anyone may send them, and the program checks the market's
status and the dispute window.

A leaked attestor can propose a wrong result, halt open markets and create markets that spend
the Authority's SOL and the treasury's mUSDC. A guardian challenges a wrong result inside the
dispute window (900 s as set up in `docs/deploy.md`). That window is a `Config` value: the admin
key can set it from 60 s to 7 days at any time, and `finalize` reads it when it runs, so it
catches a feed error, not a wrong operator. The admin stops new markets with
`horagon-ops pause`, then replaces the attestor with an `update_config` transaction. `horagon-ops`
has no command for that yet, so it is built by hand with `updateConfig` from the SDK's program
client.

The attestor also holds the Clutch Window reserve (docs/clutch-window.md): it may deposit up to
1,000 mUSDC of its own into an open NBA pool, swap 1 mUSDC as the deposit's guard, withdraw its
own pm-AMM LP shares and claim what they pay. pm-AMM's `withdraw_liquidity` and
`deposit_liquidity` are permissionless for the signer's own LpPosition, so this needs no program
change and gives the attestor no reach into the Authority's shares or the treasury. A leaked
attestor could leave a reserve in a pool after a halt (trading would continue on it): the watcher,
`horagon-ops clutch-withdraw` with the attestor key and the watchdog's chain-only
`clutch-invariant` page all cover that. Every halt path either carries the withdraw in the same
transaction or is followed by one (docs/clutch-window.md 5.3).

Web push (pings): the keeper sends only to endpoints whose host is on the push-service allowlist
(FCM, Mozilla, Apple, Windows), checked again at send time, so a row written into
`push_subscriptions` cannot make the keeper fetch another host; logs carry the HTTP status and
the first 8 hex characters of the endpoint's SHA-256 only. VAPID_PRIVATE_KEY lives in the
keeper's env on the VPS only (never in the web app, never in a log); the web app holds the public
key.

A leaked agent key is bounded by what the agent wallet holds: a thief can spend only its own
capped SOL and play mUSDC, and can move prices, without the memo. Stop `horagon-agent` and stop
funding it. Its trades are already outside the metric, because its wallet is listed as
`team-burner` in `docs/metrics-wallets.json`. The sponsor, attestor and treasury are not
reachable with it.

## Threats and measures

| Threat                | Measure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sponsor farming       | Allow list per instruction; 30 tx/h per wallet and per IP hash; daily SOL cap; every user signature checked locally before any RPC call                                                                                                                                                                                                                                                                                                                                                                     |
| Sponsor rent farming  | ATA rent counted as spend at creation; 26 new ATAs a day per wallet, 78 per IP hash; none for a wallet that closed one away outside a claim                                                                                                                                                                                                                                                                                                                                                                 |
| Sponsor budget drain  | The last `SPONSOR_RESERVE_SOL` (unset: min(0.5, cap/4); must stay under the cap) of the daily cap is spent only for wallets with a sponsored trade that landed on an earlier UTC day, so fresh wallets (or one burner whose first trade landed today) cannot turn sponsored trades off for everyone; the API logs 50% and 80% of the cap and the first reserve-only refusal once a UTC day and the keeper pages them; the keeper pages a sponsor under 1 SOL; `/api/v1/health` shows the sponsor's lamports |
| Market id squatting   | pm-AMM's `initialize_market` is open to any signer, so an id anyone can compute lets them create the market PDA first. A new market's id is 8 random bytes the keeper stores in `market_id_reservations` before it sends the create; a restart reuses it, and an id whose PDA someone else took is replaced by a fresh one (page `market-id-taken`)                                                                                                                                                         |
| Malicious API input   | zod on every input, unknown fields refused, 64 KB body limit (4 KB for `POST /api/v1/tx/submit`), problem+json errors without RPC URLs or stacks                                                                                                                                                                                                                                                                                                                                                            |
| Script injection      | Every page has a nonce-based CSP with `'strict-dynamic'` (no eval, no inline scripts); the browser connects only to the API base and loads images and fonts from its own origin, so an injected script does not run and cannot send the play wallet's key elsewhere                                                                                                                                                                                                                                         |
| Wrong result          | Two-step resolution (propose, a challenge window, finalize). The attestor compares a Final with balldontlie before it proposes: a disagreement holds it and pages a guardian; a proposal no second source checked (no key, or no answer in 10 min) pages a guardian with a box-score link; a disagreement seen inside the window pages a challenge. After a challenge the keeper leaves the new proposal to a guardian: its policy, since the program would also accept the attestor                        |
| Feed failure          | No proposal unless ESPN still shows Final at the draft's score with periods that add up; a feed silent 2 min in Q4/OT, or from S + 1h40m (80 min before `end_ts`), alerts the guardian; 10 min in Q4/OT halts the market                                                                                                                                                                                                                                                                                    |
| Key leak through logs | Keeper and `horagon-ops` logs redact `token` and `secretKey` fields (pino); errors are logged as `errorSummary` everywhere (no stack, URLs cut to the host, 300 characters); keys never in URLs; the balldontlie key goes in a request header only, never in a log or an error                                                                                                                                                                                                                              |
| Supply chain          | Lockfile, pinned versions, actions pinned by commit SHA, `pnpm audit`, osv-scanner, gitleaks and `cargo audit` in CI                                                                                                                                                                                                                                                                                                                                                                                        |

## Sponsor rent is spend

The user owns every token account the sponsor creates for them and may close it to any address,
so the rent the sponsor paid comes back only from cooperative users. Horagon never counts it as
float: the daily SOL cap charges it at creation (`getMinimumBalanceForRentExemption(165)` per
create, read once from the RPC), and the sponsor budget assumes none of it returns. A claim
never returns it: pm-AMM's `claim_winnings` burns both sides, pays the winning one, and closes
the player's YES and NO accounts itself, rent to the player, so the claim transaction carries
no close of its own. The keeper records each sponsor-paid ATA, checks every 10 minutes whether
it still exists, and alerts `ata-close:<wallet>` when one closed to an address other than the
sponsor (or to one it cannot trace), unless pm-AMM closed it inside a `claim_winnings`; the API
then opens no more accounts for that wallet. A first trade on a market costs the sponsor the
fee plus two ATAs (YES and NO), about 0.003 SOL on devnet (Tier 0, S3a).

## Upgrade authority

The upgrade authority of `horagon` can replace the program, and with it every rule above. At
deploy it is the admin key (`deployer.json`), a hot key on the operator's machine. Runbook
procedure M moves it to a cold key that stays offline; `node ops/check-upgrade-authority.mjs`
reads the current one from chain. `Config.admin` stays the deployer: the program checks the
stored admin, never the upgrade authority, so pausing creation, replacing the attestor and
withdrawing the treasury keep working, and a leaked admin key can no longer change the code.
Until the operator signs procedure M, the deployer key remains the upgrade authority.

## Content Security Policy

The play wallet's secret key lives in the browser's localStorage (`apps/web/lib/burner.ts`), so
a script injected into a page could read it. Every page is sent with this policy
(`apps/web/lib/csp.ts`, set by `apps/web/proxy.ts` with a nonce drawn per request; `/verify`
adds `https:` to `connect-src`, below):

```
default-src 'self'; script-src 'self' 'nonce-<per request>' 'strict-dynamic';
style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self';
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

- Scripts run only with the request's nonce, which Next puts on its own scripts, or when a
  nonced script loads them (`'strict-dynamic'`: the page chunks, and web3.js on the first wallet
  action). No `'unsafe-eval'` and no `'unsafe-inline'` for scripts; inline event handlers are
  refused. `next dev` adds `'unsafe-eval'` for React's error overlay, never a production build.
- `connect-src` is the API base the browser client uses (`NEXT_PUBLIC_API_BASE`, same-origin
  `/api/v1` by default; an absolute base adds its origin). Outside `/verify` the browser opens
  no other connection: no RPC, since the API relays every transaction. A test fails if browser
  code calls `fetch`, a socket, a beacon or an RPC connection outside the API client.
- `/verify/<market>` is the one exception: its `connect-src` adds `https:`. The page checks a
  result without trusting Horagon, so the viewer's browser reads the market accounts from a
  Solana RPC the viewer picks (the cluster's public RPC by default, any other pasted in) and
  fetches the evidence from the URI stored on chain, which may sit on another origin than the
  site (results written before the domain move name the earlier host), then falls back to the
  API's copy. None of these hosts can be listed ahead of time, so the page allows any `https:`
  host and no other scheme (no `http:`, no `wss:`). Only that route is widened (`isVerifyPage`:
  exactly one path segment after `/verify/`); every other page keeps the list above.
  The network test allows exactly the verify view's two uses of `fetch`
  (`apps/web/components/verify-view.tsx`, loaded by the `/verify` page alone), by file, count
  and reason; a call anywhere else still fails it.
- A page's policy is fixed when its document loads, and a client-side (`next/link`) move keeps
  the policy of the page it started on. Every link into `/verify` is therefore a plain `<a>`,
  which loads a new document with the `/verify` policy; a test fails on a `next/link`, router
  push or redirect to `/verify`. Leaving `/verify` by its own `next/link` links keeps the wider
  `connect-src` in that tab until the next full load. The other pages' code opens no new
  connection, so this only widens what an injected script could reach; the script rules above,
  which stop the injection, are the same on every page.
- Styles allow `'unsafe-inline'`: React writes `style=""` attributes into the server HTML
  (motion's first frame) and the chart library adds a `<style>` element at run time; neither
  can carry a nonce. Images and fonts load from this origin only, so an injected style cannot
  send data to another host.
- `frame-ancestors 'none'` beside `X-Frame-Options: DENY`; `X-Content-Type-Options` and
  `Referrer-Policy` stay as before (`apps/web/next.config.ts`).
- A nonce needs a page rendered per request: the root layout waits for the connection, so
  `/me`, `/agent` and the 404 are no longer prerendered. The share images, icons, manifest,
  calendar and API are not pages and are unchanged.
- zod probes `Function('')` before it builds its schemas; `apps/web/instrumentation-client.ts`
  turns the probe off in the browser so pages log no violation.

## GitHub Actions

Every `uses:` names a commit SHA, with the tag in a comment. To move to a newer release, read
the SHA with `git ls-remote --tags https://github.com/<owner>/<repo>` (for an annotated tag,
the `^{}` line is the commit) and change both. `dtolnay/rust-toolchain` has no release tags:
it is pinned to the commit its `stable` branch pointed at, read with
`git ls-remote https://github.com/dtolnay/rust-toolchain refs/heads/stable`. Every workflow
runs with `contents: read` only.

The program workflow also pins the tools it installs, in its `env` block
(`.github/workflows/program.yml`):

- Agave `AGAVE_VERSION` (4.1.2), from its versioned installer
  `https://release.anza.xyz/v<version>/install`. It is the release Anchor 1.2.2's avm switches to
  (`docs/spikes.md`). To bump it, check the tag with
  `git ls-remote https://github.com/anza-xyz/agave refs/tags/v<version>`.
- avm, from the Anchor repository at tag `v<ANCHOR_VERSION>` (1.2.2) with `--locked`, then
  `avm install` of that version. `ANCHOR_VERSION` must match `[toolchain]` in `Anchor.toml`;
  check the tag with `git ls-remote https://github.com/solana-foundation/anchor refs/tags/v<version>`.
- cargo-audit `CARGO_AUDIT_VERSION` (0.23.0) with `--locked`. The newest release is the highest
  `cargo-audit/v*` tag of
  `git ls-remote --tags https://github.com/rustsec/rustsec 'refs/tags/cargo-audit/v*'`.

The cache key names all three versions, so a bump installs afresh.

## Accepted advisories

Two scanners run in CI. `pnpm audit --prod --audit-level high` reads its list from the root
`package.json` (`pnpm.auditConfig.ignoreGhsas`) and sees production dependencies only.
osv-scanner reads `osv-scanner.toml`, sees every package of `pnpm-lock.yaml` and `Cargo.lock`,
and fails on any advisory not listed there; each entry expires on 2027-02-19, so it is reviewed
again.

- `GHSA-3gc7-fjrx-p6mg` (bigint-buffer 1.1.5, via `@solana/spl-token`; both lists): no fixed
  release exists for the web3.js 1.x line; it decodes u64 fields of accounts returned by the
  RPC, never user input.
- `GHSA-82x6-q7mm-w9cf`, `GHSA-v5mp-jgw5-2x6j`, `GHSA-4qx8-w7c3-pj3p`, `GHSA-9j65-hcg3-gc64`,
  `GHSA-9qmh-m7c6-f92p`, `GHSA-h895-cgqg-jf52` (toml 3.0.0, via `@anchor-lang/core` in the
  pm-AMM vendor package; both lists): it parses `Anchor.toml` in tooling only.
- `GHSA-67mh-4wv8-2f99` (esbuild 0.18.20, via drizzle-kit; osv-scanner only): a devDependency of
  `packages/db` used to generate migrations; it never runs esbuild's serve mode and ships in
  nothing deployed.
- `GHSA-g7r4-m6w7-qqqr` (esbuild 0.27.7, via tsup; osv-scanner only): a devDependency of
  `packages/sdk` and its vendored pm-AMM SDK, used by the build only. The keeper runs on tsx with
  esbuild 0.28.2, which has no advisory.
- `GHSA-w5hq-g745-h8pq` (uuid 8.3.2, via `jayson` in `@solana/web3.js`; osv-scanner only):
  moderate. `v3()`, `v5()` and `v6()` skip the bounds check on an output buffer the caller
  passes (fixed in 11.1.1). jayson 4.3.0 is its only dependent and calls only `v4()`, with no
  arguments; no Horagon source imports uuid.
- `GHSA-528h-pc64-c93x` (stream-json 1.9.1, via `jayson`; osv-scanner only): moderate. The
  `pick`, `ignore`, `filter` and `replace` path filters take O(depth²) time (fixed in 3.5.0).
- `GHSA-hqr4-qq8f-hg3x` (stream-json 1.9.1; osv-scanner only): moderate. The JSONC parser and
  the verifier re-scan a comment on every chunk (fixed in 3.6.0).
- `GHSA-mjw6-4jj6-33hc` (stream-json 1.9.1; osv-scanner only): moderate. The Assembler allows
  prototype pollution through a `__proto__` key (fixed in 3.6.0).

  For all three: jayson 4.3.0 is stream-json's only dependent and requires it only in
  `lib/utils.js`. Every build of `@solana/web3.js` (Node, browser, React Native) loads
  `jayson/lib/client/browser`, which requires only `uuid` and `lib/generateRequest.js`, and
  that requires only `uuid`; no Horagon source imports stream-json.
- `RUSTSEC-2025-0141` (bincode 1.3.3; osv-scanner only): informational, unmaintained, no
  vulnerability. Its maintainers stopped development and call 1.3.3 complete. It comes in
  through `anchor-lang` 1.2.2 and the Solana crates (`solana-instruction`, `solana-sysvar`,
  `solana-zk-sdk`); the program never uses it directly.
- `RUSTSEC-2026-0620` (curve25519-dalek 4.1.3; osv-scanner and cargo audit, published
  2026-11-29): scalar multiplication can be wrong in the AVX-512 backend only, on x86_64. In
  4.0.0 to 4.1.3 that backend is compiled only on nightly Rust and selected only on a CPU with
  `avx512ifma` and `avx512vl`. The program builds for SBF, and host test builds use stable Rust,
  so the backend is never compiled. The fix is 5.1.0, which no release of `anchor-lang` 1.2.2's
  Solana crates accepts yet; `solana-address`, `solana-curve25519`, `solana-zk-sdk` and
  `spl-token-confidential-transfer-proof-generation` pull it in. cargo audit reads the same
  exception from `.cargo/audit.toml`.

The uuid and stream-json advisories are not in `ignoreGhsas` on purpose: they are moderate, and
`pnpm audit` fails only on high or critical. They are accepted rather than fixed because each
fix is a major version of a transitive dependency of `@solana/web3.js` 1.x, which an override
could break.

Review this list whenever a dependency is upgraded.

## Not yet covered (later tiers)

Sign-In With Solana for `/ops`, API keys, general read rate limits, a `horagon-ops`
command for `update_config` (attestor and guardians), and redaction in the API's logger. A
second guardian is not set: the config's second guardian slot is empty, and one guardian
confirms every result.
