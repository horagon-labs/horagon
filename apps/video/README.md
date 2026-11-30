# @horagon/video

What was your team's chance at the low?

This package renders Horagon's promo and a recap of each night, from the API's real answers and in the product's own look. The face is the web's dial, built from the same geometry (`apps/web/lib/chrono/geometry.ts`) and the same colour roles (`apps/web/lib/chrono/tokens.ts`). It sits on ivory with one ink. No past night is drawn in live blue. Every needle position is a price the market really stood at. Every number on screen is read from a saved API answer, and no number is typed by hand.

Everything here is play money on Solana devnet. The prices you see were moved by the disclosed Reference agent (horagon:bot), wallet `7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z`, and each video says so wherever a price moves.

## The pipeline

```
pnpm --filter @horagon/video run fetch -- 2026-11-27 2026-11-28 2026-11-29
pnpm --filter @horagon/video run derive
pnpm --filter @horagon/video run captions
pnpm --filter @horagon/video run render            # or: -- --only promo|recap|stills [--out <dir>]
pnpm --filter @horagon/video run studio            # preview in Remotion Studio
```

Use `run fetch`, not the bare `pnpm --filter @horagon/video fetch`. Without `run`, pnpm 10 starts its own built-in `fetch` command and skips the script.

1. **fetch** (`scripts/fetch.ts`) saves the answers to `data/<ET date>/`. Each file keeps its URL, its fetch time and its HTTP status. The answers saved are `/nights/{date}`, `/games?date=`, and for each NBA game `/games/{id}`, `/games/{id}/history` and `/evidence/{id}/winner` (the raw bytes and their sha256). `/record` is saved once per run. For every proposed result, fetch also runs the web's own `/verify` checks (`apps/web/lib/verify.ts`) against the public devnet RPC. It records every account and every byte those checks read, plus the confirmation status of the proposal and finalize signatures and each one's transaction (`getTransaction`: slot, block time, error and every account key). `fetch -- --tx-only <dates>` adds only those transaction reads to chain files already saved, and changes nothing else; the public RPC rate-limits, so the script retries with a growing pause.
2. **derive** (`scripts/derive.ts`) writes `src/data/story.json` from the saved answers, using the product's pure functions:
   - the hero's moments come from `nightMoments` in `packages/api/src/nights.ts`. These are the pinned S8 rules. Production's `/nights` does not serve them yet, so derive recomputes them from `/history`, the way `nightGame` does;
   - the upset rule is `isUpset` in `packages/sdk`;
   - clocks and percents use `gameClock` and `percent` in `apps/web/lib/format.ts`;
   - the result check replays `verifyMarket` over the recorded reads, offline.
3. **captions** writes `captions/<composition>.json`, one timed track per composition, in the shape `@remotion/captions` uses.
4. **render** bundles once, then renders the MP4s and a set of PNG stills with Remotion's CLI. The output goes outside the repo, to `<repo>/../media/video` by default (or `HORAGON_MEDIA_DIR`). Renders are never committed. If Remotion cannot download its own Chrome Headless Shell, the script uses `HORAGON_BROWSER`, or else a cached Playwright headless shell from `%LOCALAPPDATA%/ms-playwright`.

## The rules a video follows

- **Hero.** The hero is the finished game whose eventual winner had the lowest market chance at any point: the winner's low. A finished game is final, with its result checked on chain. Ties go to the later game clock. The rule is `pickHero` in `src/story/rules.ts`, and the code applies it to each night and across all nights. Nobody picks the hero by hand. `derive` prints the hero it computed, and `test/story.test.ts` checks it against the rule.
- **Upset.** The winner opened at 33% or less (`UPSET_MAX_BPS`). An upset is marked by an outlined tag and the word "Upset", never by colour alone.
- **Disclosure.** Under every moving face sits "Price moves: Reference agent (horagon:bot), n of m swaps". Each composition also has its own disclosure scene with the wallet in full. The fan count is shown as read, and nothing says a crowd or fans moved a price.
- **Check.** The sha256 of the published evidence is shown beside the hash stored in the GameMarket account. The verdict uses the web's `/verify` words. The proposal and finalize signatures appear in full, mono, in groups of 4. The API serves the signatures; the chain ties them to the market: `derive` marks each one `sigOnMarket` only when its transaction, read from the RPC, succeeded and its account keys include this GameMarket, and the frame then says "Both transactions carry this GameMarket, read from the chain". A signature that was not read, or that does not carry the GameMarket, is labelled "from the API" instead. `test/story.test.ts` checks every saved signature against its GameMarket.
- **Words.** No country, city or person, and ET/UTC times only. Never bet, wager, odds, gamble, luck or crowd, and no exclamation mark (`test/wording.ts`). The end card reads "Game time, kept.", horagon.xyz, and "Play money on Solana devnet".

## Compositions

| Id                                                               | Size      | Length |
| ---------------------------------------------------------------- | --------- | ------ |
| `Promo-1080x1920`, `Promo-1920x1080`, `Promo-1080x1080`          | as named  | 24 s   |
| `NightRecap` (prop `date`, an ET date that has been snapshotted) | 1080×1920 | 32 s   |

The promo runs in this order:

- the question;
- the hero's face falling to the winner's low, with the score and game clock;
- the comeback to Final, where the needle pins, the time ring is removed and the brass CloseIndex stays;
- who moved the prices;
- the check;
- the end card.

The recap shows:

- every game of the night as a small face, with its needle falling from the winner's open to the winner's low, and under the grid who moved those prices (the reference agent's share of the night's swaps). Six games or fewer get two columns of larger faces; the last row is centred;
- the upsets, marked by an outlined tag and its words, never by colour alone;
- the night's hero;
- the record line: results checked on chain, and `/record`;
- who moved the prices;
- the end card.

## Audio

This package generates no audio. Both compositions take an optional `audio` prop, `{ voice?, music?, musicVolume? }`, with a `staticFile` path or a URL. The voice-over is written as data in `src/script.ts`: one line per beat, with target start and end times inside its scene (`src/timeline.ts`). Every number in the voice-over is read from the story. The burned-in captions show the same lines in the product voice. A line that is already on screen as a title (the hook, the end card) is not repeated as a caption. Clocks, scores and counts in the lines use no-break spaces (`keep` in `src/script.ts`), so a burned-in caption never splits "Q2 3:05" or "4 of 10 games"; a voice reads them as spaces. In the recap, the hero's lines follow the face's own beats (`RECAP_HERO` in `src/timeline.ts`): the game while the needle falls, the low only once the face reaches it, the final at Final.

## Snapshot notes

- ET 2026-11-27 and 2026-11-28 are complete: every game is final and every result is checked.
- ET 2026-11-29 was saved as-is early on Nov 30 (UTC), while its games were still running. The fetch times are in its files. One final game was still halted, with no result on chain yet. The recap says "final when read", and its unfinished games are drawn without a needle. To snapshot the night again once it is over, run `fetch -- 2026-11-29`, then `derive` and `captions`.
- No agent cap is drawn. Per-swap times are not served by the public API, so `cappedAt` is passed as null.

## Fonts

The fonts are Space Grotesk 400/500 and JetBrains Mono 400/500, the same families the web uses. Both are self-hosted from the OFL `@fontsource` packages (latin subsets) and loaded with `@remotion/fonts`, which holds each frame until the fonts are in. Nothing is fetched from Google.

## Licence: Remotion

Remotion is not open source under an OSI licence. It is free under the Remotion Free License for:

- an individual;
- a for-profit organization with up to 3 employees;
- a non-profit;
- anyone evaluating it before commercial use.

A for-profit organization with 4 or more employees needs a paid Company License (remotion.dev/docs/license). Horagon uses it as an individual or small team, which the free tier covers. Check this again if the team grows past 3 people. The full terms are in `node_modules/remotion/LICENSE.md`.
