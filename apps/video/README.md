# @horagon/video

What was your team's chance at the low?

This package renders Horagon's promo and a recap of each night, from the API's real answers and in the product's own look. The face is the web's dial, built from the same geometry (`apps/web/lib/chrono/geometry.ts`) and the same colour roles (`apps/web/lib/chrono/tokens.ts`). It sits on ivory with one ink. No past night is drawn in live blue. Every needle position is a price the market really stood at. Every number on screen is read from a saved API answer, and no number is typed by hand.

Everything here is play money on Solana devnet. The prices you see were moved by the disclosed Reference agent (horagon:bot), wallet `7Da24CpktL9Cp4st1iQ3U4ZKHgsRYXXEJx5oGbgFWP1Z`, and each video says so wherever a price moves.

## The pipeline

```
pnpm --filter @horagon/video run fetch -- 2026-11-27 2026-11-28 2026-11-29
pnpm --filter @horagon/video run derive
pnpm --filter @horagon/video run voice             # ELEVENLABS_API_KEY in the shell; spends credits
pnpm --filter @horagon/video run voice:measure
pnpm --filter @horagon/video run captions
pnpm --filter @horagon/video run voice:track
pnpm --filter @horagon/video run render            # or: -- --only promo|recap|stills [--out <dir>]
pnpm --filter @horagon/video run studio            # preview in Remotion Studio
```

`render` also takes `--frames Promo-1080x1920` (only those promo frames), `--date 2026-11-28` (only that night) and `--music-volume 0.18`.

Use `run fetch`, not the bare `pnpm --filter @horagon/video fetch`. Without `run`, pnpm 10 starts its own built-in `fetch` command and skips the script.

1. **fetch** (`scripts/fetch.ts`) saves the answers to `data/<ET date>/`. Each file keeps its URL, its fetch time and its HTTP status. The answers saved are `/nights/{date}`, `/games?date=`, and for each NBA game `/games/{id}`, `/games/{id}/history` and `/evidence/{id}/winner` (the raw bytes and their sha256). `/record` is saved once per run. For every proposed result, fetch also runs the web's own `/verify` checks (`apps/web/lib/verify.ts`) against the public devnet RPC. It records every account and every byte those checks read, plus the confirmation status of the proposal and finalize signatures and each one's transaction (`getTransaction`: slot, block time, error and every account key). `fetch -- --tx-only <dates>` adds only those transaction reads to chain files already saved, and changes nothing else; the public RPC rate-limits, so the script retries with a growing pause.
2. **derive** (`scripts/derive.ts`) writes `src/data/story.json` from the saved answers, using the product's pure functions:
   - the hero's moments come from `nightMoments` in `packages/api/src/nights.ts`. These are the pinned S8 rules. Production's `/nights` does not serve them yet, so derive recomputes them from `/history`, the way `nightGame` does;
   - the upset rule is `isUpset` in `packages/sdk`;
   - clocks and percents use `gameClock` and `percent` in `apps/web/lib/format.ts`;
   - the result check replays `verifyMarket` over the recorded reads, offline.
3. **voice** (`scripts/voice.ts`) reads every line of the script aloud with ElevenLabs (the voice Eric, `cjVigY5qzO86Huf0OWal`, on model `eleven_v3` at natural stability 0.5 and speed 1, with no audio tags) into `audio/<composition>/<lineId>.mp3`, with the words it said beside it in `<lineId>.txt`. The key comes from `ELEVENLABS_API_KEY` in the environment only, and is never printed. A file that already exists is kept, so no credit is spent twice; `-- --force [--only <composition>]` makes them again. The voice reads `spoken(text)` (`src/spoken.ts`): plain spaces for the no-break ones, "horagon bot" for horagon:bot, and "E T" for the zone.
4. **voice:measure** (`scripts/voice-measure.ts`) measures each file with ffprobe and ffmpeg's `silencedetect` at -40 dB: the speech ends where the trailing silence starts, and the silences inside it are its pauses. It writes `data/voice.json`, which is committed. A composition is measured only when every line has a file. A line whose recorded words differ from what the script reads now is stale: the run lists it and exits 1, the test fails, and that composition falls back to the fixed timeline until the line is made and measured again.
5. **captions** writes `captions/<composition>.json`, one timed track per composition, in the shape `@remotion/captions` uses.
6. **voice:track** (`scripts/voice-track.ts`) lays each line file at its line's start (`adelay`), mixes them with `amix` (`normalize=0`), brings the mix to about -16 LUFS with a two-pass `loudnorm`, and pads it to the composition's length, as `audio/<composition>/voice.wav`.
7. **render** bundles once, then renders the MP4s and a set of PNG stills with Remotion's CLI. The audio folder is the bundle's `--public-dir`: a composition whose voice is current plays its `voice.wav`, with `audio/music/promo.mp3` (the promo) or `audio/music/recap.mp3` (the recaps) under it when that file exists. The output goes outside the repo, to `<repo>/../media/video` by default (or `HORAGON_MEDIA_DIR`). Renders are never committed. If Remotion cannot download its own Chrome Headless Shell, the script uses `HORAGON_BROWSER`, or else a cached Playwright headless shell from `%LOCALAPPDATA%/ms-playwright`.

## The rules a video follows

- **Hero.** The hero is the finished game whose eventual winner had the lowest market chance at any point: the winner's low. A finished game is final, with its result checked on chain. Ties go to the later game clock. The rule is `pickHero` in `src/story/rules.ts`, and the code applies it to each night and across all nights. Nobody picks the hero by hand. `derive` prints the hero it computed, and `test/story.test.ts` checks it against the rule.
- **Upset.** The winner opened at 33% or less (`UPSET_MAX_BPS`). An upset is marked by an outlined tag and the word "Upset", never by colour alone.
- **Disclosure.** Under every moving face sits "Price moves: Reference agent (horagon:bot), n of m swaps". Each composition also has its own disclosure scene with the wallet in full. The fan count is shown as read, and nothing says a crowd or fans moved a price.
- **Check.** The sha256 of the published evidence is shown beside the hash stored in the GameMarket account. The verdict uses the web's `/verify` words. The proposal and finalize signatures appear in full, mono, in groups of 4. The API serves the signatures; the chain ties them to the market: `derive` marks each one `sigOnMarket` only when its transaction, read from the RPC, succeeded and its account keys include this GameMarket, and the frame then says "Both transactions carry this GameMarket, read from the chain". A signature that was not read, or that does not carry the GameMarket, is labelled "from the API" instead. `test/story.test.ts` checks every saved signature against its GameMarket.
- **Words.** No country, city or person, and ET/UTC times only. The banned-word list and the no-exclamation rule live in `test/wording.ts`, which every caption and card passes. The end card reads "Game time, kept.", horagon.xyz, and "Play money on Solana devnet".

## Compositions

| Id                                                               | Size      | Length |
| ---------------------------------------------------------------- | --------- | ------ |
| `Promo-1080x1920`, `Promo-1920x1080`, `Promo-1080x1080`          | as named  | voice  |
| `NightRecap` (prop `date`, an ET date that has been snapshotted) | 1080×1920 | voice  |

Each composition is as long as its recorded voice (the lengths are in `captions/*.json`); a night with no recorded voice yet keeps the fixed 32 s, and the promo without one 24 s.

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

## Audio and timing

The audio lives outside the repo, in `<repo>/../media/video/audio` (or `$HORAGON_MEDIA_DIR/audio`). The line files, the tracks and the music beds are never committed; only the measure, `data/voice.json`, is.

The voice-over is written as data in `src/script.ts`: one line per beat, and every number in it is read from the story. The video is cut to the voice, and the voice is never squeezed or sped up (`src/timeline.ts`):

- Each scene lasts as long as its lines take to say: a 200 ms lead-in, each line's measured speech, and a 350 ms breath after each line.
- No scene is ever shorter than its fixed length (`PROMO`, `RECAP`). Those fixed lengths are its visual minimum, and the whole timeline for a composition with no recorded voice, so a new night still renders, silent.
- A caption is on screen exactly while its line is spoken.
- Each night's recap gets its own length (`calculateMetadata` in `src/Root.tsx`).

The faces move with the voice:

- The hero's needle falls while the game is named. It reaches the low as the low line starts, and holds it while the line is said.
- It then climbs back, never quicker than on the fixed timeline. It reaches Final as the voice says "Final". In the promo, that is the pause after "Then the comeback." in the measured line.
- In the recap, the low line comes only once the face is at the low, and the final line comes at Final.

The burned-in captions show the same lines in the product voice. A line that is already on screen as a title (the hook, the end card) is not repeated as a caption. Clocks, scores and counts in the lines use no-break spaces (`keep` in `src/script.ts`), so a caption never splits "Q2 3:05" or "4 of 10 games"; the voice reads them as spaces.

Both compositions take an optional `audio` prop, `{ voice?, music?, musicVolume? }`. Each is a path inside the public dir or a URL, and `render` fills it in. The music bed rises over 420 ms and fades out over the last 1.2 s, so it never stops on a cut. To hear the voice in Studio, run `pnpm --filter @horagon/video exec remotion studio src/index.ts --public-dir=<audio dir>`, then pass the prop.

## Site capture

The films also show the live site itself. `capture` records it with headless Edge over the Chrome DevTools Protocol, using only Node's own `fetch` and `WebSocket`, so nothing is installed. Each run starts a fresh profile with no extensions and deletes it at the end, so no cookie is kept. Frames go straight to ffmpeg as H.264 at a constant 30 fps (BT.709, yuv420p). If the page does not repaint, its last frame is held, as a screen would hold it.

```
pnpm --filter @horagon/video run capture -- --shots <shots json> [--only P1-04,T6-02] [--out <dir>]
pnpm --filter @horagon/video run capture -- --live nba-401910067 --from-clock "Q4 5:00" --until final \
  [--tail 180] [--shot P3-04 --shots <shots json>] [--scroll-to "Resolution block"]
pnpm --filter @horagon/video run capture -- --live nba-401910067 --from-time 2026-12-01T05:59:50Z \
  --until 2026-12-01T06:01:30Z --scroll-to "Resolution block" --shot P5-02 --shots <shots json>
```

- **Shots.** Each `site-clip` shot runs at its own viewport and device scale. The tool waits for the load, the fonts and 1.5 s with no request in flight, then runs the shot's actions: `load`, `waitForText`, `scrollTo`, `hover`, `emulateMedia` and `holdFrameSec`. It writes `<id>.mp4` for the shot's length, `<id>.png` at the midpoint, and `<id>.json` with what was loaded, the site version and the capture time. A shot with `recordFrom: navigate` starts recording at the page's first painted frame. In every other shot, the actions set the frame first and the clip holds it. Targets the shot list describes in words map to the site's own elements in `TARGETS` (`scripts/capture-rules.ts`). Scrolling never leaves a line of text cut off at the sticky header or at the play-money banner.
- **Live.** The tool polls `/api/v1/games/<id>` every 5 s. It records the game page from the given game clock to the final plus the tail, then writes a 15 s timelapse built from 1 frame every 10 s over the whole run. To record from tip-off, start it before tip-off. Run against a game that is already final, it captures nothing and exits 2 with a message saying so. `--from-time` and `--until <UTC time>` record a fixed window instead, for example the result's proposal at `end_ts`.
- **Never.** The tool clicks nothing. It refuses any action whose selector or text names a wallet, signing, 18 or age. Before a request leaves the browser, the tool fails any non-GET to the site, any `/api/v1/tx` or `/api/v1/faucet` call, and any `sendTransaction`, `simulateTransaction` or `requestAirdrop` RPC body. Before it closes, it checks that the 18+ and wallet keys never reached the page's storage.
- Clips go to `<repo>/../media/video/clips` (or `HORAGON_MEDIA_DIR/clips`) and are never committed. Everything on screen is play money on Solana devnet. Any clip where a price moves must carry the Reference agent (horagon:bot) disclosure, either the site's own activity line or a caption.

## Snapshot notes

- ET 2026-11-27 and 2026-11-28 are complete: every game is final and every result is checked.
- ET 2026-11-29 was first saved early on Nov 30 (UTC), while its games were still running, and saved again at 02:03 UTC on Dec 1, once the night was over: all 10 games are final and all 10 results are checked. The fetch times are in its files.
- A night saved while games still run says "final when read", and its unfinished games are drawn without a needle. To snapshot it again once it is over, run `fetch -- <date>`, then `derive` and `captions`.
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
