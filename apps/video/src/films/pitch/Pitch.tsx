// The pitch film, 1920×1080 at 30 fps: the script as data (script.ts), cut to its recorded voice
// (film/timeline.ts), drawn in the product's own look. Every number on screen is a PITCH_FACTS
// value; captured clips are played from the render's public dir; a value or shot that cannot be
// read yet is a marked slot (draft only).
import { AbsoluteFill, interpolate, Sequence, useCurrentFrame, useVideoConfig } from 'remotion'
import { PLAY_MONEY_NOTICE } from '../../../../../packages/sdk/src/notice'
import { DialMark } from '../../../../web/components/chrono/dial-mark'
import { timeLeftFraction } from '../../../../web/lib/chrono/geometry'
import readme from '../../../data/films/code/b70f44f-README_md.json'
import mcpOut from '../../../data/films/mcp/P5-04-stdout.json'
import { Face } from '../../components/Face'
import { HeroFace } from '../../components/HeroFace'
import { enter } from '../../components/motion'
import { AGENT_NAME, engraving } from '../../copy'
import {
  Card,
  ChainCard,
  ClipShot,
  CodeShot,
  type FilmAudio,
  FilmCaptions,
  FilmFrame,
  QuoteCard,
  ShotSpan,
  Slate,
  Strip,
  short,
  TerminalShot,
} from '../../film/components'
import type { FilmCut } from '../../film/timeline'
import { pathOf, story } from '../../story'
import { steadyClock } from '../../story/clock'
import { C, FONT, MACHINE } from '../../theme'
import { toFrame } from '../../timeline'
import { pitchCut } from './cut'
import { ATL_BOS, PITCH_FACTS as F, KEEPER_BARS, OKC_MIL, utc } from './facts'
import { CORNER_TAG, PITCH, type PitchDraw, QUESTION } from './script'

export type PitchProps = { audio?: FilmAudio }

const big = { fontFamily: FONT.product, fontWeight: 500, letterSpacing: '-0.015em' } as const

/** The span of a shot by id. */
function spanOf(cut: FilmCut, id: string): readonly [number, number] {
  for (const s of cut.scenes) for (const x of s.shots) if (x.id === id) return x.span
  throw new Error(`no shot ${id}`)
}

/**
 * ATL @ BOS from the open to the low (P1-02) and on to Final (P1-03): one face, real points. From
 * frame 0 the question sits over it while the needle starts to fall (draft 4: motion and a number
 * on screen in the first second).
 */
function AtlBos(p: { cut: FilmCut }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const fall = spanOf(p.cut, 'P1-02')
  const fin = spanOf(p.cut, 'P1-03')
  const s1 = p.cut.scenes[0]
  const lowCap = s1?.captions[0]?.span[0] ?? fall[0] + 3000
  const f = (ms: number) => toFrame(ms - fall[0])
  const low = Math.max(f(lowCap), Math.round(fps * 1.6))
  const final = Math.max(f(fin[0]) + Math.round(fps * 0.6), low + Math.round(fps * 1.6))
  const timing = {
    start: Math.round(fps * 0.3),
    low,
    leave: Math.max(low + Math.round(fps * 1.2), final - Math.round(fps * 1.4)),
    final,
    pin: final + Math.round(fps * 0.3),
  }
  const g = ATL_BOS.game
  // The question holds until the voice moves on to the market (the scene's second sentence).
  const askedUntil = toFrame((s1?.subtitles[1]?.span[0] ?? fall[0] + 4000) - fall[0])
  const q = Math.min(
    enter(frame, 0, fps, 360),
    interpolate(frame, [askedUntil - 8, askedUntil + 4], [1, 0], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }),
  )
  return (
    <AbsoluteFill>
      <Card width={1560} style={{ marginTop: 60 }}>
        <HeroFace game={g} path={pathOf(g.id)} timing={timing} size={660} s={1} direction="row" />
      </Card>
      <div
        style={{
          position: 'absolute',
          top: 92,
          left: 0,
          right: 0,
          textAlign: 'center',
          ...big,
          fontSize: 64,
          opacity: q,
        }}
      >
        {QUESTION}
      </div>
      <Strip
        text={`Redrawn from /api/v1/games/${g.id}/history · saved ${utc(g.sources.history.fetchedAt)}`}
      />
    </AbsoluteFill>
  )
}

/** P2-01: the price frozen at the cap while the game and the model run on to Final. */
export function Capped() {
  const frame = useCurrentFrame()
  const { durationInFrames } = useVideoConfig()
  const g = ATL_BOS.game
  // A read whose clock runs back up (a post-game "Q4 12:00") is a feed glitch, never drawn.
  const steady = steadyClock(ATL_BOS.history.snapshots)
  const snaps = steady.filter((s) => s.ts >= ATL_BOS.cappedAt)
  const capSnap = [...steady].reverse().find((s) => s.ts <= ATL_BOS.cappedAt)
  const run = capSnap ? [capSnap, ...snaps] : snaps
  const k = Math.min(
    run.length - 1,
    Math.round(
      interpolate(frame, [0, Math.max(1, durationInFrames - 20)], [0, run.length - 1], {
        extrapolateRight: 'clamp',
      }),
    ),
  )
  const at = run[k] as (typeof run)[number]
  const final = at.clockSecs === null && at.period >= 4
  const held = g.closed ?? 0
  // ATL is away: its model chance is 1 − the home-side modelProb.
  const model = at.modelProb === null ? null : 1 - at.modelProb
  const openTs = pathOf(g.id)[0]?.ts ?? at.ts
  const ring = g.endTs ? timeLeftFraction(openTs, g.endTs, at.ts) : null
  const clock = final
    ? 'Final'
    : `Q${at.period} ${Math.floor((at.clockSecs ?? 0) / 60)}:${String((at.clockSecs ?? 0) % 60).padStart(2, '0')}`
  return (
    <AbsoluteFill>
      <Card width={1560}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 72 }}>
          <Face
            size={640}
            prob={held}
            model={model}
            open={pathOf(g.id)[0]?.prob ?? null}
            ring={ring}
            number={F.heldPct.value.replace('%', '')}
            caption={`${g.away} to win`}
            engraving={engraving(g)}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22, minWidth: 760 }}>
            <div style={{ ...MACHINE, fontSize: 54, display: 'flex', gap: 28 }}>
              <span>
                {g.away} {at.awayScore}
              </span>
              <span style={{ color: C.muted }}>–</span>
              <span>
                {at.homeScore} {g.home}
              </span>
              <span style={{ color: C.muted, marginLeft: 12 }}>{clock}</span>
            </div>
            <div
              style={{
                ...MACHINE,
                fontSize: 30,
                border: `2px solid ${C.ink}`,
                borderRadius: 999,
                padding: '8px 22px',
                alignSelf: 'flex-start',
              }}
            >
              {`Price held · ${F.heldPct.value} since ${F.capClock.value}`}
            </div>
            <div style={{ ...MACHINE, fontSize: 26, color: C.muted }}>
              {`capped: ${F.capKind.value}, ${F.capClock.value} · ${AGENT_NAME}`}
            </div>
            <div style={{ ...MACHINE, fontSize: 24, color: C.muted, display: 'flex', gap: 12 }}>
              <svg width={22} height={22} viewBox="0 0 16 16" aria-hidden="true">
                <polygon points="8,13 2.5,3.5 13.5,3.5" fill={C.ink} />
              </svg>
              <span>our model, still moving</span>
            </div>
          </div>
        </div>
      </Card>
      <Strip
        text={`Redrawn from /api/v1/games/${g.id}/history · saved ${utc(g.sources.history.fetchedAt)}`}
      />
    </AbsoluteFill>
  )
}

/** P2-03: OKC @ MIL, the night after the fix: open, low, first lead, Final. */
function OkcMil() {
  const { durationInFrames, fps } = useVideoConfig()
  const g = OKC_MIL.game
  const n = durationInFrames
  const timing = {
    start: Math.round(fps * 0.3),
    low: Math.round(n * 0.3),
    leave: Math.round(n * 0.42),
    final: Math.round(n * 0.8),
    pin: Math.round(n * 0.8) + Math.round(fps * 0.3),
  }
  return (
    <AbsoluteFill>
      <Card width={1560}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, alignItems: 'center' }}>
          <HeroFace game={g} path={pathOf(g.id)} timing={timing} size={600} s={1} direction="row" />
          <div style={{ ...MACHINE, fontSize: 24, color: C.muted }}>
            {`${g.date} · ET · first lead ${g.moments.firstLead?.clock ?? ''} · the bot still trading at ${F.okcLastTrade.value}`}
          </div>
        </div>
      </Card>
      <Strip
        text={`Redrawn from /api/v1/games/${g.id}/history · saved ${utc(g.sources.history.fetchedAt)}`}
      />
    </AbsoluteFill>
  )
}

/** "2:01" for a film time in ms. */
const mmss = (ms: number) =>
  `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`

function TitleCard(p: { end?: boolean; builtAtMs?: number }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const a = enter(frame, 0, fps, 720)
  const b = enter(frame, Math.round(fps * 0.35), fps, 720)
  const c = enter(frame, Math.round(fps * 0.6), fps, 520)
  return (
    <AbsoluteFill
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'column',
        gap: 30,
      }}
    >
      <div style={{ opacity: a }}>
        <DialMark size={110} face={C.raised} ring={C.brass} needle={C.ink} hub={C.ink} />
      </div>
      <div style={{ ...MACHINE, fontSize: 40, letterSpacing: '0.42em', opacity: a }}>HORAGON</div>
      <div style={{ ...big, fontSize: 112, lineHeight: 1.04, opacity: a }}>Game time, kept.</div>
      <div
        style={{
          opacity: b,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <div style={{ ...MACHINE, fontSize: 42 }}>www.horagon.xyz</div>
        {p.end ? (
          <div style={{ ...MACHINE, fontSize: 30, color: C.muted }}>
            github.com/horagon-labs/horagon
          </div>
        ) : (
          <div style={{ ...MACHINE, fontSize: 30, color: C.muted }}>Solana devnet</div>
        )}
        <div style={{ fontSize: 32, color: C.ink, marginTop: 8 }}>{PLAY_MONEY_NOTICE}</div>
        {p.end && (
          <div
            style={{
              fontSize: 22,
              color: C.muted,
              marginTop: 14,
              textAlign: 'center',
              lineHeight: 1.5,
            }}
          >
            Built with an AI coding agent · not audited · one key holder
            <br />
            Voice and music: ElevenLabs
          </div>
        )}
      </div>
      {p.builtAtMs !== undefined && (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            bottom: 70,
            transform: `translateX(-50%) translateY(${(1 - c) * 10}px)`,
            opacity: c,
            ...MACHINE,
            fontSize: 24,
            whiteSpace: 'nowrap',
            border: `1.5px solid ${C.ink}`,
            borderRadius: 999,
            padding: '8px 22px',
            background: C.raised,
          }}
        >
          {`New this hackathon (from ${F.windowFrom.value}): proof strip · /agent · Clutch Window · ${F.fleetCount.value} fleet agents → ${mmss(p.builtAtMs)}`}
        </div>
      )}
    </AbsoluteFill>
  )
}

/** P3-01: one seed against an order book, then the depth L₀·√(T − t) as a ring that thins. */
function Depth() {
  const frame = useCurrentFrame()
  const { fps, durationInFrames } = useVideoConfig()
  const split = Math.round(durationInFrames * 0.33)
  const lead = Number(F.createLeadMin.value)
  const endH = Number(F.endOffsetH.value)
  const total = lead + endH * 60
  const medianM = (() => {
    const m = F.median.value.match(/(\d+) h (\d+) min/)
    return Number(m?.[1]) * 60 + Number(m?.[2])
  })()
  if (frame < split) {
    const a = enter(frame, 0, fps, 420)
    return (
      <Card width={1500}>
        <div
          style={{
            display: 'flex',
            gap: 120,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: a,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, opacity: 0.35 }}>
            <div style={{ ...MACHINE, fontSize: 26, marginBottom: 8 }}>
              Order book · a maker every game
            </div>
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <div key={`row-${i * 37}`} style={{ display: 'flex', gap: 12 }}>
                <div style={{ width: 140 + ((i * 37) % 90), height: 30, background: C.muted }} />
                <div
                  style={{
                    width: 120 + ((i * 53) % 110),
                    height: 30,
                    border: `2px solid ${C.muted}`,
                  }}
                />
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 22 }}>
            <div style={{ ...MACHINE, fontSize: 26 }}>pm-AMM pool · one deposit</div>
            <div
              style={{
                width: 360,
                height: 360,
                borderRadius: '50%',
                border: `3px solid ${C.ink}`,
                background: C.raised,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexDirection: 'column',
              }}
            >
              <div style={{ ...MACHINE, fontSize: 64, fontWeight: 500 }}>{F.seed.value}</div>
              <div style={{ fontSize: 30, color: C.muted }}>mUSDC seed</div>
            </div>
          </div>
        </div>
      </Card>
    )
  }
  // The ring: 270° from creation to the end; its width is the depth left, √(T − t) / √T.
  const prog = interpolate(frame, [split, durationInFrames - fps], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const R = 300
  const cx = 960
  const cy = 450
  const ang = (m: number) => -135 + (270 * m) / total
  const pt = (deg: number, r: number) => {
    const t = ((deg - 90) * Math.PI) / 180
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)] as const
  }
  const width = (m: number) => 4 + 80 * Math.sqrt(Math.max(0, total - m) / total)
  const steps = 120
  const shown = Math.round(steps * prog)
  const segs = Array.from({ length: shown }, (_, i) => {
    const m0 = (total * i) / steps
    const m1 = (total * (i + 1)) / steps
    const [x0, y0] = pt(ang(m0), R)
    const [x1, y1] = pt(ang(m1), R)
    return (
      <line
        key={`seg-${m0}`}
        x1={x0}
        y1={y0}
        x2={x1}
        y2={y1}
        stroke={C.ink}
        strokeWidth={width(m0)}
        strokeLinecap="butt"
      />
    )
  })
  const now = total * prog
  const [tx, ty] = pt(ang(now), R + 70)
  const [mx, my] = pt(ang(lead + medianM), R)
  const [mlx, mly] = pt(ang(lead + medianM), R + 120)
  const [tipx, tipy] = pt(ang(lead), R)
  const [tiplx, tiply] = pt(ang(lead), R + 110)
  const tick = Math.floor(frame / (fps / 2)) % 2 === 0
  return (
    <AbsoluteFill>
      <svg
        width={1920}
        height={1080}
        style={{ position: 'absolute', inset: 0 }}
        role="img"
        aria-label="pm-AMM depth ring"
      >
        <title>pm-AMM depth ring</title>
        <circle cx={cx} cy={cy} r={R} fill="none" stroke={C.ruleFaint} strokeWidth={2} />
        {segs}
        <circle cx={tx} cy={ty} r={tick ? 9 : 6} fill={C.brass} />
        <line x1={tipx} y1={tipy} x2={tiplx} y2={tiply} stroke={C.muted} strokeWidth={2} />
        {prog > (lead + medianM) / total && (
          <line x1={mx} y1={my} x2={mlx} y2={mly} stroke={C.brass} strokeWidth={3} />
        )}
      </svg>
      <div
        style={{
          position: 'absolute',
          left: tiplx - 130,
          top: tiply - 54,
          width: 260,
          textAlign: 'center',
          ...MACHINE,
          fontSize: 24,
          color: C.muted,
        }}
      >
        tip-off
      </div>
      {prog > (lead + medianM) / total && (
        <div
          style={{
            position: 'absolute',
            left: mlx + 10,
            top: mly - 20,
            width: 460,
            ...MACHINE,
            fontSize: 24,
          }}
        >
          {`median final · ${F.median.value}`}
          <br />
          {`${F.depthLeftPct.value} of the depth left`}
        </div>
      )}
      <div
        style={{
          position: 'absolute',
          left: 1380,
          top: 300,
          width: 440,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <div style={{ ...MACHINE, fontSize: 30 }}>L₀·√(T − t)</div>
        <div style={{ fontSize: 26, color: C.muted, lineHeight: 1.35 }}>
          {`Created ${F.createLeadMin.value} min before tip-off · ends ${F.endOffsetH.value} h after it`}
        </div>
        <div style={{ fontSize: 26, color: C.muted, lineHeight: 1.35 }}>
          The ring thins as time runs out; the brass dot is the even loss rate
        </div>
      </div>
      <Strip text={`${F.paper.source} · ${F.createLeadMin.source} · ${F.endOffsetH.source}`} />
    </AbsoluteFill>
  )
}

/** P3-02: the end-time study, one row lit at a time, the 3 h row last. */
export function EndTimes() {
  const frame = useCurrentFrame()
  const { durationInFrames } = useVideoConfig()
  const rows: Array<[string, string]> = [
    [F.median.value, 'median final'],
    [F.at245.value, `${F.playing245.value} still playing`],
    [F.at3h.value, `${F.playing3h.value} still playing · our end`],
  ]
  const lit = Math.min(rows.length - 1, Math.floor((frame / durationInFrames) * rows.length * 1.15))
  return (
    <AbsoluteFill>
      <Card width={1300}>
        <div style={{ ...MACHINE, fontSize: 28, color: C.muted, marginBottom: 30 }}>
          {`${F.studied.value} regular-season games, from the scheduled tip-off`}
        </div>
        {rows.map(([t, w], i) => (
          <div
            key={t}
            style={{
              display: 'flex',
              gap: 50,
              alignItems: 'baseline',
              padding: '22px 30px',
              borderTop: `1.5px solid ${C.ruleFaint}`,
              background: i === lit ? C.raised : 'transparent',
              borderLeft: `6px solid ${i === lit ? C.brass : 'transparent'}`,
              opacity: i <= lit ? 1 : 0.35,
            }}
          >
            <span style={{ ...MACHINE, fontSize: 60, width: 420 }}>{t}</span>
            <span style={{ fontSize: 44 }}>{w}</span>
          </div>
        ))}
      </Card>
      <Strip text={F.studied.source} />
    </AbsoluteFill>
  )
}

export function Counterfactual() {
  const [winner] = F.miaGame.value.split(' ')
  return (
    <AbsoluteFill>
      <Card width={1400}>
        <div style={{ ...MACHINE, fontSize: 28, color: C.muted, marginBottom: 24 }}>
          {`${F.miaGame.value} · ET 2026-11-27`}
        </div>
        <div style={{ ...big, fontSize: 64, lineHeight: 1.15, textWrap: 'balance' }}>
          {`An end at ${F.at245.value} would have closed this market at ${F.miaAltClock.value}, ${winner} ${F.miaAltScore.value}`}
        </div>
        <div style={{ ...MACHINE, fontSize: 26, color: C.muted, marginTop: 30 }}>
          {`${AGENT_NAME}, ${F.miaSwaps.value} swaps; fans ${F.miaFans.value}`}
        </div>
      </Card>
      <Strip text={F.miaAltClock.source} />
    </AbsoluteFill>
  )
}

export function FanCall() {
  return (
    <AbsoluteFill>
      <ChainCard
        head={`The only fan call so far, on a counted market · ${F.fanGame.value} · ET 2026-11-27`}
        sig={F.fanSig.value}
        rows={[
          ['Time', F.fanTime.value],
          ['Fee payer', `sponsor ${short(F.feePayer.value)} · fee ${F.fanFee.value} lamports`],
          [
            'Fan wallet',
            `${short(F.fanWallet.value)} · ${F.fanSolBefore.value} SOL before, ${F.fanSolAfter.value} SOL after`,
          ],
          ['The call', `${F.fanIn.value} mUSDC in · ${F.fanOut.value} outcome tokens out`],
          ['Instructions', `${F.fanIx.value} Swap`],
        ]}
        foot={`https://explorer.solana.com/tx/${F.fanSig.value}?cluster=devnet`}
      />
      <Strip text={`Drawn from ${F.fanSig.source}`} />
    </AbsoluteFill>
  )
}

/** P5-01: seconds from the end time to the keeper's proposal, one bar per result. */
export function Keeper() {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const max = Math.max(...KEEPER_BARS.map((b) => b.secs))
  return (
    <AbsoluteFill>
      <Card width={1500}>
        <div style={{ ...MACHINE, fontSize: 26, color: C.muted, marginBottom: 18 }}>
          Seconds from the end time to the keeper's proposal · ET 11-28 and 11-29
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {KEEPER_BARS.map((b, i) => {
            const a = enter(frame, Math.round(i * fps * 0.12), fps, 420)
            return (
              <div
                key={b.id}
                style={{ display: 'flex', alignItems: 'center', gap: 18, height: 36 }}
              >
                <span style={{ ...MACHINE, fontSize: 22, width: 64, textAlign: 'right' }}>
                  {b.secs}
                </span>
                <div
                  style={{
                    width: 760 * (b.secs / max) * a,
                    height: 22,
                    background: C.ink,
                    borderRadius: 3,
                  }}
                />
                <span style={{ ...MACHINE, fontSize: 20, color: C.muted, opacity: a }}>
                  ✓ matches nba.com
                </span>
              </div>
            )
          })}
        </div>
        <div style={{ fontSize: 24, color: C.muted, marginTop: 18 }}>
          {`Every market so far: ${F.proofFinal.value} of ${F.proofCreated.value} results final on chain · /api/v1/proof, read ${F.proofAt.value}`}
        </div>
      </Card>
      <Strip text={F.bars.source} />
    </AbsoluteFill>
  )
}

function Mcp() {
  const lines = mcpOut.lines.filter((l, i, a) => i < a.length - 1 || l !== '')
  return (
    <AbsoluteFill>
      <TerminalShot
        command={`node packages/mcp/scripts/smoke.mjs verify_resolution '{"gameId":"nba-401910049"}'`}
        lines={lines}
        label={`Real session, recorded ${F.mcpAt.value} · public devnet RPC · waits shortened`}
        perLineMs={140}
      />
    </AbsoluteFill>
  )
}

function Nights() {
  const nights = story.nights.filter((n) =>
    ['2026-11-27', '2026-11-28', '2026-11-29'].includes(n.date),
  )
  return (
    <AbsoluteFill>
      <Card width={1700}>
        <div style={{ display: 'flex', gap: 40, justifyContent: 'center' }}>
          {nights.map((n) => (
            <div
              key={n.date}
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                gap: 16,
                alignItems: 'center',
              }}
            >
              <div style={{ ...MACHINE, fontSize: 28 }}>{`ET ${n.date.slice(5)}`}</div>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 10,
                  justifyContent: 'center',
                  width: 520,
                }}
              >
                {n.games.map((g) => (
                  <Face key={g.id} size={92} prob={g.low?.prob ?? null} density="mini" />
                ))}
              </div>
              <div style={{ ...MACHINE, fontSize: 24, color: C.muted }}>
                {`${n.games.length} markets · bot ${n.calls.agent} · fans ${n.calls.fans}`}
              </div>
            </div>
          ))}
        </div>
        <div style={{ ...big, fontSize: 48, textAlign: 'center', marginTop: 40 }}>
          {`${F.markets.value} markets · bot ${F.botTotal.value} swaps · fans ${F.fanTotal.value}`}
        </div>
        <div
          style={{ ...MACHINE, fontSize: 24, color: C.muted, textAlign: 'center', marginTop: 12 }}
        >
          {`Price moves: ${AGENT_NAME}, ${F.botTotal.value} of ${Number(F.botTotal.value) + Number(F.fanTotal.value)} swaps · each face stops at its winner's low`}
        </div>
      </Card>
      <Strip
        text={`Redrawn from /api/v1/nights/<date> and /games/{id} · saved ${nights.map((n) => utc(n.source.fetchedAt)).join(', ')}`}
      />
    </AbsoluteFill>
  )
}

function Quote() {
  return (
    <AbsoluteFill>
      <QuoteCard
        header={`docs/metrics.md:20-21 @ ${F.metricsCommit.value} · committed ${F.metricsAt.value}, before the first counted market`}
        text={F.metricsQuote.value.replace(/\*\*/g, '')}
      />
    </AbsoluteFill>
  )
}

function AgentKit() {
  return (
    <AbsoluteFill>
      <Card width={1500}>
        <div style={{ ...big, fontSize: 60, lineHeight: 1.15, textWrap: 'balance' }}>
          Agent kit · every swap says horagon:bot + agent:&lt;name&gt; · dry run by default
        </div>
        <div style={{ ...MACHINE, fontSize: 32, color: C.ink, marginTop: 34, lineHeight: 1.45 }}>
          {F.agentKit.value}
        </div>
      </Card>
      <Strip text={F.agentKit.source} />
    </AbsoluteFill>
  )
}

/** P6-07 (and TB-01): what was built during the hackathon window, each with what production shows of it. */
export function Built() {
  const frame = useCurrentFrame()
  const rows: Array<[string, string]> = [
    ['Proof strip and chain tape on the home page', 'live'],
    ['Agents board with a calibration measure, /agent', 'live'],
    [
      "Clutch Window: team liquidity for a close game's last minutes, out with the halt",
      `deployed · FLAG_CLUTCH ${F.clutchFlag.value}`,
    ],
    [
      "A Web Push ping when a followed team's game opens its window",
      `behind FLAG_CLUTCH (${F.clutchFlag.value})`,
    ],
    [
      `${F.fleetCount.value} fleet agents on the open agent kit`,
      `dry run · ${F.fleetSol.value} SOL · ${F.fleetSwaps.value} swaps`,
    ],
  ]
  return (
    <AbsoluteFill>
      <Card width={1600}>
        <div style={{ ...MACHINE, fontSize: 26, color: C.muted, letterSpacing: '0.06em' }}>
          {`BUILT DURING THE HACKATHON · FROM ${F.windowFrom.value}`}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 28 }}>
          {rows.map(([what, state], i) => (
            <div
              key={what}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: 40,
                padding: '18px 0',
                borderTop: `1.5px solid ${C.rule}`,
                opacity: enter(frame, 6 + i * 5, 30),
              }}
            >
              <div style={{ ...big, fontSize: 38, lineHeight: 1.2 }}>{what}</div>
              <div style={{ ...MACHINE, fontSize: 26, whiteSpace: 'nowrap' }}>{state}</div>
            </div>
          ))}
        </div>
      </Card>
      <Strip
        text={`Read ${F.clutchFlag.readAt?.slice(0, 16).replace('T', ' ')}Z: /api/v1/flags, /api/v1/agents, devnet getBalance of the fleet wallets · README "Built during the hackathon"`}
      />
    </AbsoluteFill>
  )
}

/** P6-07 (draft 6): what was built during the hackathon window, as production reads it on 2026-12-03. */
function BuiltNow() {
  const frame = useCurrentFrame()
  const rows: Array<[string, string]> = [
    [
      "Clutch Window: team liquidity for a close game's last minutes, out by the halt",
      `${F.clutchOn.value} · fired in ${F.clutchFired.value} of ${F.clutchNightGames.value}, ET ${F.clutchNight.value.slice(5)}`,
    ],
    ["A Web Push ping when a followed team's game opens its window", F.pushLive.value],
    [
      `${F.fleetCountNow.value} fleet agents on the open agent kit`,
      `live since ${F.fleetLiveDate.value} · ${F.fleetSwapsNow.value} swaps`,
    ],
    ['Proof strip and chain tape on the home page', F.proofLive.value],
    ['Agents board with a calibration measure, /agent', F.proofLive.value],
  ]
  return (
    <AbsoluteFill>
      <Card width={1600}>
        <div style={{ ...MACHINE, fontSize: 26, color: C.muted, letterSpacing: '0.06em' }}>
          {`BUILT DURING THE HACKATHON · FROM ${F.windowFrom.value}`}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 28 }}>
          {rows.map(([what, state], i) => (
            <div
              key={what}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'baseline',
                gap: 40,
                padding: '18px 0',
                borderTop: `1.5px solid ${C.rule}`,
                opacity: enter(frame, 6 + i * 5, 30),
              }}
            >
              <div style={{ ...big, fontSize: 38, lineHeight: 1.2 }}>{what}</div>
              <div style={{ ...MACHINE, fontSize: 26, whiteSpace: 'nowrap' }}>{state}</div>
            </div>
          ))}
        </div>
      </Card>
      <Strip
        text={`Read ${F.clutchOn.readAt?.slice(0, 16).replace('T', ' ')}Z: /api/v1/flags, /api/v1/games?date=${F.clutchNight.value} and each game's .clutch, /api/v1/agents · README.md:231-234 @ ${F.fleetLiveDate.source.split(' @ ')[1]}`}
      />
    </AbsoluteFill>
  )
}

/** A signature cut on purpose: its first and last 8 characters. */
const sigShort = (sig: string) => `${sig.slice(0, 8)}…${sig.slice(-8)}`
/** The game page's own one-decimal form (apps/web/lib/chrono/clutch-reserve.ts:51, toFixed(1)). */
const points1 = (v: string) => Number(v).toFixed(1)

/**
 * P6-08 (draft 6): the Clutch Window's first event, ORL @ DAL. The depth the keeper measured
 * before and after its deposit, as the price impact of a 10 mUSDC buy (a quote from the pool's
 * state, not a trade): two bars that grow to their values, then how the reserve left, as the
 * voice says "At the final horn".
 */
function ClutchDepth(p: { cut: FilmCut }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const before = Number(F.impactBefore.value)
  const after = Number(F.impactAfter.value)
  const shotStart = spanOf(p.cut, 'P6-08')[0]
  const horn = p.cut.scenes
    .find((s) => s.id === 'S6')
    ?.captions.find((c) => c.caption.anchor === 'At the final horn')?.span[0]
  const hornAt = horn === undefined ? Math.round(fps * 5) : toFrame(horn - shotStart)
  const a = enter(frame, Math.round(fps * 0.2), fps, 900)
  const b = enter(frame, Math.round(fps * 1.1), fps, 900)
  const out = enter(frame, hornAt, fps, 520)
  const W = 1000
  const bar = (label: string, value: number, grow: number, ink: string) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 28, height: 76 }}>
      <span style={{ ...MACHINE, fontSize: 30, width: 150, color: C.muted }}>{label}</span>
      <div
        style={{
          width: (W * value * grow) / before,
          height: 46,
          background: ink,
          borderRadius: 4,
        }}
      />
      <span style={{ ...MACHINE, fontSize: 40, opacity: grow }}>
        {`${value.toFixed(2)} points`}
      </span>
    </div>
  )
  return (
    <AbsoluteFill>
      <Card width={1560}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <div style={{ ...MACHINE, fontSize: 26, color: C.muted, letterSpacing: '0.06em' }}>
            {`TEAM LIQUIDITY · ${F.clutchGame.value} · ET ${F.clutchNight.value.slice(5)}`}
          </div>
          <div style={{ ...MACHINE, fontSize: 40 }}>
            {`${F.clutchClock.value} · ${F.clutchScore.value}`}
          </div>
        </div>
        <div style={{ ...big, fontSize: 52, lineHeight: 1.15, marginTop: 34 }}>
          {`${F.clutchProbe.value} mUSDC buy, price impact: ${F.impactBefore.value} points before, ${F.impactAfter.value} after`}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 36 }}>
          {bar('before', before, a, C.muted)}
          {bar('after', after, b, C.ink)}
        </div>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 22,
            marginTop: 38,
            paddingTop: 28,
            borderTop: `1.5px solid ${C.rule}`,
          }}
        >
          <div
            style={{
              ...MACHINE,
              fontSize: 28,
              border: `2px solid ${C.ink}`,
              borderRadius: 999,
              padding: '8px 22px',
              whiteSpace: 'nowrap',
              alignSelf: 'flex-start',
            }}
          >
            Team liquidity, never counted as a fan
          </div>
          <div
            style={{
              ...MACHINE,
              fontSize: 28,
              whiteSpace: 'nowrap',
              opacity: out,
              transform: `translateY(${(1 - out) * 8}px)`,
            }}
          >
            {`+${F.clutchAmount.value} mUSDC once · out at the final horn · Final: ${F.clutchFinal.value}`}
          </div>
        </div>
      </Card>
      <Strip
        text={`From /api/v1/games/${F.clutchGameId.value} .clutch · depth quoted from the pool, not a trade (page: ${points1(F.impactBefore.value)}, ${points1(F.impactAfter.value)}) · deposit ${sigShort(F.clutchDepositSig.value)}, in full in pitch-sources.srt`}
      />
    </AbsoluteFill>
  )
}

function Code() {
  return (
    <AbsoluteFill>
      <CodeShot
        path="README.md"
        commit={readme.commit}
        first={269}
        lines={readme.lines.slice(268, 272)}
        lit={[271, 272]}
      />
    </AbsoluteFill>
  )
}

function Sources() {
  return (
    <AbsoluteFill>
      <Card width={1500}>
        <div style={{ ...big, fontSize: 54, lineHeight: 1.15 }}>
          Sources for every number: the video description and pitch-sources.srt
        </div>
        <div style={{ ...MACHINE, fontSize: 28, color: C.muted, marginTop: 30, lineHeight: 1.6 }}>
          {`API reads ${F.apiRead.value}, ${F.proofAt.value} and ${F.proofNowAt.value} · devnet getTransaction · code at ${F.codeCommit.value} and afc48a6`}
          <br />
          {`Upgrade key: ${F.upgradeKey.value}, read ${F.upgradeKey.readAt?.slice(0, 10)}`}
        </div>
      </Card>
    </AbsoluteFill>
  )
}

function Draw(p: { id: string; d: PitchDraw; builtAtMs?: number; cut: FilmCut }) {
  switch (p.d.draw) {
    case 'hero':
    case 'heroFinal':
      return null // drawn once across both spans (AtlBos)
    case 'title':
      return <TitleCard builtAtMs={p.builtAtMs} />
    case 'capped':
      return <Capped />
    case 'okc':
      return <OkcMil />
    case 'depth':
      return <Depth />
    case 'endTimes':
      return <EndTimes />
    case 'counterfactual':
      return <Counterfactual />
    case 'clip':
      return <ClipShot id={p.id} clip={p.d.clip} />
    case 'slate':
      return <Slate title={p.d.title} lines={p.d.lines} tokens={p.d.tokens} />
    case 'fanCall':
      return <FanCall />
    case 'keeper':
      return <Keeper />
    case 'mcp':
      return <Mcp />
    case 'nights':
      return <Nights />
    case 'quote':
      return <Quote />
    case 'agentKit':
      return <AgentKit />
    case 'built':
      return <BuiltNow />
    case 'clutch':
      return <ClutchDepth cut={p.cut} />
    case 'code':
      return <Code />
    case 'sources':
      return <Sources />
    case 'end':
      return <TitleCard end />
  }
}

export function Pitch(p: PitchProps) {
  const cut = pitchCut()
  const shots = PITCH.scenes.flatMap((s) => s.shots)
  const heroSpan = [spanOf(cut, 'P1-02')[0], spanOf(cut, 'P1-03')[1]] as const
  const builtAt = cut.scenes.find((x) => x.id === 'S6')?.span[0]
  return (
    <FilmFrame audio={p.audio} cut={cut} cornerTag={CORNER_TAG}>
      {shots.map((s) => (
        <ShotSpan key={s.id} span={spanOf(cut, s.id)}>
          <Draw id={s.id} d={s.props} builtAtMs={builtAt} cut={cut} />
        </ShotSpan>
      ))}
      <Sequence
        from={toFrame(heroSpan[0])}
        durationInFrames={toFrame(heroSpan[1]) - toFrame(heroSpan[0])}
        layout="none"
      >
        <AtlBos cut={cut} />
      </Sequence>
      <FilmCaptions cut={cut} />
    </FilmFrame>
  )
}
