// The technical film, 1920×1080 at 30 fps: the script as data (script.ts), cut to its recorded
// voice (film/timeline.ts), drawn in the product's own look. Code is read from files saved with
// git show at a named commit (code.ts); terminal shots print saved real output; chain cards are
// drawn from saved devnet reads; every number is a TECH_FACTS value. Four shots reuse the pitch's
// drawings (the end-time study, the counterfactual, the keeper bars, the capped price).
import type { ReactNode } from 'react'
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion'
import { PLAY_MONEY_NOTICE } from '../../../../../packages/sdk/src/notice'
import { DialMark } from '../../../../web/components/chrono/dial-mark'
import mcpT1 from '../../../data/films/mcp/T1-04.json'
import outT1 from '../../../data/films/mcp/T1-04-stdout.json'
import mcpT7 from '../../../data/films/mcp/T7-02.json'
import outT7 from '../../../data/films/mcp/T7-02-stdout.json'
import mcpT7b from '../../../data/films/mcp/T7-03.json'
import outT7b from '../../../data/films/mcp/T7-03-stdout.json'
import evidence from '../../../data/films/tech/evidence-nba-401910049.json'
import gate from '../../../data/films/tech/gate.json'
import { enter } from '../../components/motion'
import {
  Card,
  ClipShot,
  CodePanels,
  type FilmAudio,
  FilmCaptions,
  FilmFrame,
  groups4,
  ShotSpan,
  Strip,
  short,
  TerminalShot,
} from '../../film/components'
import type { FilmCut } from '../../film/timeline'
import { C, FONT, MACHINE } from '../../theme'
import { Capped, Counterfactual, EndTimes, Keeper } from '../pitch/Pitch'
import { codeOf } from './code'
import { techCut } from './cut'
import { TECH_FACTS as F, SEED_RETURNS } from './facts'
import { TECH_CORNER, TECHNICAL, type TechDraw } from './script'

export type TechnicalProps = { audio?: FilmAudio }

const big = { fontFamily: FONT.product, fontWeight: 500, letterSpacing: '-0.015em' } as const

function spanOf(cut: FilmCut, id: string): readonly [number, number] {
  for (const s of cut.scenes) for (const x of s.shots) if (x.id === id) return x.span
  throw new Error(`no shot ${id}`)
}

/** Fades a child in after `at` frames. */
function In(p: { at: number; children: ReactNode; ms?: number }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const a = enter(frame, p.at, fps, p.ms ?? 420)
  return <div style={{ opacity: a, transform: `translateY(${(1 - a) * 12}px)` }}>{p.children}</div>
}

// ---- T1 ------------------------------------------------------------------------------------------

function Gaps() {
  const { fps } = useVideoConfig()
  const rows: Array<[string, string]> = [
    ['No pause', 'end_ts is fixed when the pool is created'],
    ['No early end', 'the pool trades until end_ts or until its liquidity is gone'],
    ['No oracle of its own', "resolve_market takes the market authority's signature"],
  ]
  return (
    <AbsoluteFill>
      <Card width={1500}>
        <div style={{ ...MACHINE, fontSize: 26, color: C.muted, marginBottom: 26 }}>
          The pm-AMM program, as it is
        </div>
        {rows.map(([a, b], i) => (
          <In key={a} at={Math.round(fps * (0.2 + i * 0.5))}>
            <div
              style={{
                display: 'flex',
                gap: 48,
                alignItems: 'baseline',
                padding: '22px 0',
                borderTop: `1.5px solid ${C.ruleFaint}`,
              }}
            >
              <span style={{ ...big, fontSize: 56, width: 640 }}>{a}</span>
              <span style={{ ...MACHINE, fontSize: 26, color: C.muted }}>{b}</span>
            </div>
          </In>
        ))}
        <In at={Math.round(fps * 2.2)}>
          <div
            style={{
              ...big,
              fontSize: 56,
              marginTop: 30,
              paddingLeft: 30,
              borderLeft: `6px solid ${C.brass}`,
            }}
          >
            A game ends when it ends.
          </div>
        </In>
      </Card>
      <Strip
        text={`README.md:94 @ ${F.codeCommit.value} · idls/pm_amm.json (vendored pm-AMM IDL)`}
      />
    </AbsoluteFill>
  )
}

function Title() {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const a = enter(frame, 0, fps, 720)
  const b = enter(frame, Math.round(fps * 0.35), fps, 720)
  return (
    <AbsoluteFill
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'column',
        gap: 28,
      }}
    >
      <div style={{ opacity: a }}>
        <DialMark size={96} face={C.raised} ring={C.brass} needle={C.ink} hub={C.ink} />
      </div>
      <div style={{ ...MACHINE, fontSize: 36, letterSpacing: '0.42em', opacity: a }}>HORAGON</div>
      <div style={{ ...big, fontSize: 92, lineHeight: 1.06, opacity: a }}>
        How one pool keeps game time
      </div>
      <div style={{ ...MACHINE, fontSize: 30, color: C.muted, opacity: b }}>
        {`Technical walkthrough · code at ${F.codeCommit.value} · Solana devnet`}
      </div>
      <div style={{ fontSize: 30, opacity: b }}>{PLAY_MONEY_NOTICE}</div>
    </AbsoluteFill>
  )
}

// ---- T2 ------------------------------------------------------------------------------------------

function Arch() {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const W = 470
  const H = 170
  const boxes: Array<{ id: string; x: number; y: number; title: string; sub: string; at: number }> =
    [
      {
        id: 'wallet',
        x: 330,
        y: 250,
        title: 'Browser wallet',
        sub: 'holds 0 SOL · signs',
        at: 0.2,
      },
      {
        id: 'api',
        x: 330,
        y: 640,
        title: 'Web app + API',
        sub: 'sponsor co-signs allowed trades',
        at: 1.2,
      },
      {
        id: 'pm',
        x: 960,
        y: 640,
        title: 'pm-AMM program',
        sub: `not ours · ${short(F.pmAmmId.value)}`,
        at: 2.4,
      },
      {
        id: 'hor',
        x: 1590,
        y: 640,
        title: 'Horagon program',
        sub: `owns every pool · ${short(F.horagonId.value)}`,
        at: 3.4,
      },
      {
        id: 'keeper',
        x: 1590,
        y: 250,
        title: 'Keeper',
        sub: `reads the scoreboard every ${F.espnSec.value} s`,
        at: 4.6,
      },
    ]
  const a = (at: number) => enter(frame, Math.round(fps * at), fps, 420)
  const arrows: Array<{
    x1: number
    y1: number
    x2: number
    y2: number
    label: string
    at: number
  }> = [
    { x1: 330, y1: 335, x2: 330, y2: 555, label: 'a signed swap', at: 1.0 },
    { x1: 565, y1: 640, x2: 725, y2: 640, label: 'sponsor pays', at: 2.2 },
    { x1: 1355, y1: 640, x2: 1195, y2: 640, label: 'CPI, one PDA', at: 3.2 },
    { x1: 1590, y1: 335, x2: 1590, y2: 555, label: 'halt · propose', at: 4.4 },
  ]
  return (
    <AbsoluteFill>
      <svg
        width={1920}
        height={1080}
        style={{ position: 'absolute', inset: 0 }}
        role="img"
        aria-label="architecture"
      >
        <title>architecture</title>
        <defs>
          <marker id="arr" markerWidth="12" markerHeight="12" refX="10" refY="6" orient="auto">
            <path d="M0,0 L12,6 L0,12 z" fill={C.ink} />
          </marker>
        </defs>
        {arrows.map((r) => (
          <line
            key={r.label}
            x1={r.x1}
            y1={r.y1}
            x2={r.x1 + (r.x2 - r.x1) * a(r.at)}
            y2={r.y1 + (r.y2 - r.y1) * a(r.at)}
            stroke={C.ink}
            strokeWidth={3}
            markerEnd={a(r.at) > 0.9 ? 'url(#arr)' : undefined}
          />
        ))}
      </svg>
      {arrows.map((r) => (
        <div
          key={r.label}
          style={{
            position: 'absolute',
            left: (r.x1 + r.x2) / 2 + (r.x1 === r.x2 ? 20 : -110),
            top: (r.y1 + r.y2) / 2 + (r.x1 === r.x2 ? -16 : -56),
            width: 220,
            textAlign: r.x1 === r.x2 ? 'left' : 'center',
            ...MACHINE,
            fontSize: 22,
            color: C.muted,
            opacity: a(r.at),
          }}
        >
          {r.label}
        </div>
      ))}
      {boxes.map((b) => (
        <div
          key={b.id}
          style={{
            position: 'absolute',
            left: b.x - W / 2,
            top: b.y - H / 2,
            width: W,
            height: H,
            border: `2px solid ${C.ink}`,
            borderRadius: 16,
            background: C.raised,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            padding: '0 30px',
            gap: 10,
            opacity: a(b.at),
            boxShadow: b.id === 'hor' ? `inset 6px 0 0 ${C.brass}` : undefined,
          }}
        >
          <div style={{ ...big, fontSize: 40 }}>{b.title}</div>
          <div style={{ ...MACHINE, fontSize: 22, color: C.muted }}>{b.sub}</div>
        </div>
      ))}
      <Strip
        text={`Program ids: ${F.horagonId.source}; ${F.pmAmmId.source} · keeper: apps/keeper/src/tick.ts @ ${F.codeCommit.value}`}
      />
    </AbsoluteFill>
  )
}

// ---- T3 ------------------------------------------------------------------------------------------

function HaltChain() {
  const { fps } = useVideoConfig()
  const tx = (head: string, sig: string, rows: Array<[string, string]>, at: number): ReactNode => (
    <In at={Math.round(fps * at)}>
      <div
        style={{
          border: `1.5px solid ${C.ink}`,
          borderRadius: 14,
          background: C.raised,
          padding: '26px 36px',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span style={{ ...big, fontSize: 40 }}>{head}</span>
          <span style={{ ...MACHINE, fontSize: 22, color: C.muted }}>{groups4(short(sig))}</span>
        </div>
        {rows.map(([k, v]) => (
          <div key={k} style={{ display: 'flex', gap: 24, fontSize: 28 }}>
            <span style={{ width: 300, color: C.muted }}>{k}</span>
            <span style={{ ...MACHINE }}>{v}</span>
          </div>
        ))}
      </div>
    </In>
  )
  return (
    <AbsoluteFill>
      <Card width={1560}>
        <div style={{ ...MACHINE, fontSize: 26, color: C.muted, marginBottom: 20 }}>
          {`OKC @ MIL, nba-401910049 · seed ${F.seed.value} mUSDC · read on devnet`}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {tx(
            'Halt',
            F.haltSig.value,
            [
              ['Block time', F.haltTime.value],
              ['Instructions', F.haltIx.value],
              ['Back to the Authority', `${F.haltWin.value} + ${F.haltLose.value} outcome tokens`],
            ],
            0.2,
          )}
          {tx(
            'Recycle',
            F.recycleSig.value,
            [
              ['Block time', F.recycleTime.value],
              ['Instructions', F.recycleIx.value],
              ['To the treasury', `${F.recycleMusdc.value} mUSDC`],
            ],
            1.4,
          )}
        </div>
      </Card>
      <Strip text={`${F.haltSig.source} · ${F.recycleSig.source}`} />
    </AbsoluteFill>
  )
}

// ---- T4 ------------------------------------------------------------------------------------------

function Seeds() {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const seed = SEED_RETURNS[0]?.seed ?? 1000
  const max = Math.max(seed, ...SEED_RETURNS.map((r) => r.back)) * 1.08
  const H = 420
  const barW = 40
  const gap = 14
  const y = (v: number) => H - (H * v) / max
  return (
    <AbsoluteFill>
      <Card width={1560}>
        <div style={{ ...MACHINE, fontSize: 26, color: C.muted, marginBottom: 18 }}>
          {`What each counted seed came back with · ${F.seedCount.value} markets, ET 11-27 to 11-29 · mUSDC`}
        </div>
        <div style={{ position: 'relative', height: H, width: SEED_RETURNS.length * (barW + gap) }}>
          {SEED_RETURNS.map((r, i) => {
            const a = enter(frame, Math.round(fps * 0.3 + i * 1.5), fps, 420)
            const h = (H * r.back * a) / max
            return (
              <div
                key={r.id}
                style={{
                  position: 'absolute',
                  left: i * (barW + gap),
                  bottom: 0,
                  width: barW,
                  height: h,
                  background: r.back > r.seed ? C.brass : C.ink,
                  borderRadius: '3px 3px 0 0',
                }}
              />
            )
          })}
          <div
            style={{
              position: 'absolute',
              left: -10,
              right: -10,
              top: y(seed),
              borderTop: `2px dashed ${C.muted}`,
            }}
          />
          <div
            style={{
              position: 'absolute',
              right: -10,
              top: y(seed) - 38,
              ...MACHINE,
              fontSize: 24,
              color: C.muted,
            }}
          >
            {`seed ${F.seedEach.value}`}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 60, marginTop: 30, alignItems: 'baseline' }}>
          <span style={{ ...big, fontSize: 46 }}>
            {`${F.seedTotal.value} in · ${F.seedSum.value} back`}
          </span>
          <span style={{ ...MACHINE, fontSize: 26, color: C.muted }}>
            {`${F.seedAbove.value} above the seed (brass) · lowest ${F.seedMin.value} · highest ${F.seedMax.value}`}
          </span>
        </div>
      </Card>
      <Strip text={F.seedSum.source} />
    </AbsoluteFill>
  )
}

// ---- T6 ------------------------------------------------------------------------------------------

function Evidence() {
  const { fps } = useVideoConfig()
  const text = (evidence as { text: string }).text
  return (
    <AbsoluteFill>
      <Card width={1640}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
          <In at={Math.round(fps * 0.2)}>
            <div style={{ ...MACHINE, fontSize: 22, color: C.muted, marginBottom: 8 }}>
              Evidence, canonical JSON (RFC 8785) · OKC @ MIL
            </div>
            <div
              style={{
                ...MACHINE,
                fontSize: 21,
                lineHeight: 1.45,
                background: C.raised,
                border: `1.5px solid ${C.ink}`,
                borderRadius: 12,
                padding: '18px 24px',
                wordBreak: 'break-all',
              }}
            >
              {text}
            </div>
          </In>
          <In at={Math.round(fps * 1.6)}>
            <div style={{ display: 'flex', gap: 28, alignItems: 'baseline' }}>
              <span style={{ ...big, fontSize: 40 }}>SHA-256</span>
              <span style={{ ...MACHINE, fontSize: 28 }}>{groups4(F.evidenceSha.value)}</span>
            </div>
          </In>
          <In at={Math.round(fps * 2.8)}>
            <div
              style={{
                ...big,
                fontSize: 40,
                borderLeft: `6px solid ${C.brass}`,
                paddingLeft: 26,
              }}
            >
              On chain with propose_result, in the market's GameMarket account
            </div>
          </In>
        </div>
      </Card>
      <Strip text={F.evidenceSha.source} />
    </AbsoluteFill>
  )
}

// ---- T7 / T1 -------------------------------------------------------------------------------------

const SESSIONS = {
  'T1-04': { run: mcpT1, out: outT1, perLineMs: 70, size: 19 },
  'T7-02': { run: mcpT7, out: outT7, perLineMs: 220, size: 19 },
  'T7-03': { run: mcpT7b, out: outT7b, perLineMs: 260, size: 18 },
} as const

function Mcp(p: { session: keyof typeof SESSIONS }) {
  const s = SESSIONS[p.session]
  const run = s.run as { smokeRun: { command: string; ranAt: string } }
  const lines = s.out.lines.filter((l, i, a) => i < a.length - 1 || l !== '')
  return (
    <AbsoluteFill>
      <TerminalShot
        command={run.smokeRun.command}
        lines={lines}
        label={`Real session, recorded ${run.smokeRun.ranAt.replace('T', ' ')} · public devnet RPC · waits shortened`}
        perLineMs={s.perLineMs}
        size={s.size}
      />
    </AbsoluteFill>
  )
}

// ---- TB ------------------------------------------------------------------------------------------

function Built() {
  const frame = useCurrentFrame()
  const rows: Array<[string, string]> = [
    [
      "Clutch Window: team liquidity for a close game's last minutes, out with the halt",
      `deployed · FLAG_CLUTCH ${F.clutchFlag.value}`,
    ],
    [
      `${F.fleetCount.value} fleet agents on the open agent kit, listed as team`,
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
                padding: '22px 0',
                borderTop: `1.5px solid ${C.rule}`,
                opacity: enter(frame, 6 + i * 8, 30),
              }}
            >
              <div style={{ ...big, fontSize: 44, lineHeight: 1.2 }}>{what}</div>
              <div style={{ ...MACHINE, fontSize: 28, whiteSpace: 'nowrap' }}>{state}</div>
            </div>
          ))}
        </div>
      </Card>
      <Strip
        text={`Read ${F.flagsAt.value}: /api/v1/flags, /api/v1/agents, devnet getBalance of the fleet wallets`}
      />
    </AbsoluteFill>
  )
}

/** "1,265k" → 1_265_000, "1.4M" → 1_400_000. */
const units = (s: string) => {
  const n = Number(s.replace(/,/g, '').replace(/[kM]$/, ''))
  return s.endsWith('M') ? n * 1e6 : s.endsWith('k') ? n * 1e3 : n
}

function Budgets() {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const cap = units(F.cuMax.value)
  const bars: Array<{ head: string; where: string; v: string; note: string; at: number }> = [
    {
      head: 'The deposit, at prices 0.4 to 0.6',
      where: `simulated on devnet · ${F.simReads.value} reads, ${F.simDate.value}`,
      v: F.bandMax.value,
      note: `at most ${F.bandMax.value} CU · ${F.bandPct.value}% of the limit`,
      at: 0.3,
    },
    {
      head: 'The halt bundle: withdraw the reserve, then halt',
      where: `local chain (Surfpool) · ${F.surfRuns.value.toLowerCase()} runs`,
      v: F.bundleWorst.value,
      note: `worst ${F.bundleWorst.value} CU, ${F.bundleLeft.value} left · ${F.bundleBytes.value} of ${F.bundleMaxBytes.value} bytes`,
      at: 1.6,
    },
  ]
  return (
    <AbsoluteFill>
      <Card width={1600}>
        <div style={{ ...MACHINE, fontSize: 26, color: C.muted, marginBottom: 26 }}>
          {`Measured before it was turned on · compute limit ${F.cuMax.value} CU per transaction`}
        </div>
        {bars.map((b) => {
          const a = enter(frame, Math.round(fps * b.at), fps, 720)
          return (
            <div key={b.head} style={{ marginBottom: 40 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
                <span style={{ ...big, fontSize: 40 }}>{b.head}</span>
                <span style={{ ...MACHINE, fontSize: 24, color: C.muted }}>{b.where}</span>
              </div>
              <div
                style={{
                  position: 'relative',
                  height: 54,
                  border: `2px solid ${C.ink}`,
                  borderRadius: 8,
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${(100 * units(b.v) * a) / cap}%`,
                    height: '100%',
                    background: C.ink,
                  }}
                />
              </div>
              <div style={{ ...MACHINE, fontSize: 26, marginTop: 10 }}>{b.note}</div>
            </div>
          )
        })}
      </Card>
      <Strip
        text={`docs/clutch-window.md @ ${F.codeCommit.value}: ${F.bandMax.source}; ${F.bundleWorst.source}`}
      />
    </AbsoluteFill>
  )
}

// ---- T10 -----------------------------------------------------------------------------------------

function Gate() {
  return (
    <AbsoluteFill>
      <TerminalShot
        command={gate.command}
        lines={gate.lines}
        label={`r-films ${gate.commit} = main ${F.codeCommit.value} + the film package · ${gate.startedAt.replace('T', ' ')} to ${gate.endedAt.replace('T', ' ')} · exit ${gate.exit}`}
        perLineMs={90}
        size={22}
      />
    </AbsoluteFill>
  )
}

function End() {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const a = enter(frame, 0, fps, 720)
  const b = enter(frame, Math.round(fps * 0.35), fps, 720)
  return (
    <AbsoluteFill
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'column',
        gap: 24,
      }}
    >
      <div style={{ opacity: a }}>
        <DialMark size={96} face={C.raised} ring={C.brass} needle={C.ink} hub={C.ink} />
      </div>
      <div style={{ ...MACHINE, fontSize: 36, letterSpacing: '0.42em', opacity: a }}>HORAGON</div>
      <div style={{ ...big, fontSize: 104, lineHeight: 1.04, opacity: a }}>Game time, kept.</div>
      <div
        style={{
          opacity: b,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <div style={{ ...MACHINE, fontSize: 40 }}>www.horagon.xyz</div>
        <div style={{ ...MACHINE, fontSize: 28, color: C.muted }}>
          github.com/horagon-labs/horagon
        </div>
        <div style={{ ...MACHINE, fontSize: 22, color: C.muted, marginTop: 6 }}>
          {`Horagon ${F.horagonId.value} · pm-AMM ${F.pmAmmId.value}`}
        </div>
        <div style={{ fontSize: 30, marginTop: 8 }}>{PLAY_MONEY_NOTICE}</div>
        <div
          style={{
            fontSize: 22,
            color: C.muted,
            marginTop: 12,
            textAlign: 'center',
            lineHeight: 1.5,
          }}
        >
          Sources for every number: technical-sources.srt and the video description
          <br />
          Built with an AI coding agent · not audited · one key holder · Voice and music: ElevenLabs
        </div>
      </div>
    </AbsoluteFill>
  )
}

// ---- the film ------------------------------------------------------------------------------------

function Draw(p: { id: string; d: TechDraw }) {
  switch (p.d.draw) {
    case 'clip':
      return <ClipShot id={p.id} clip={p.d.clip} />
    case 'code':
      return (
        <AbsoluteFill>
          <CodePanels
            panels={p.d.panels.map((x) => ({
              path: x.path,
              commit: x.commit,
              lines: codeOf(x.commit, x.path).lines,
              ranges: x.ranges,
              lit: x.lit,
            }))}
          />
        </AbsoluteFill>
      )
    case 'mcp':
      return <Mcp session={p.d.session} />
    case 'gaps':
      return <Gaps />
    case 'title':
      return <Title />
    case 'arch':
      return <Arch />
    case 'haltChain':
      return <HaltChain />
    case 'endTimes':
      return <EndTimes />
    case 'counterfactual':
      return <Counterfactual />
    case 'seeds':
      return <Seeds />
    case 'keeper':
      return <Keeper />
    case 'evidence':
      return <Evidence />
    case 'capped':
      return <Capped />
    case 'built':
      return <Built />
    case 'budgets':
      return <Budgets />
    case 'gate':
      return <Gate />
    case 'end':
      return <End />
  }
}

export function Technical(p: TechnicalProps) {
  const cut = techCut()
  const shots = TECHNICAL.scenes.flatMap((s) => s.shots)
  return (
    <FilmFrame audio={p.audio} cut={cut} cornerTag={TECH_CORNER}>
      {shots.map((s) => (
        <ShotSpan key={s.id} span={spanOf(cut, s.id)}>
          <Draw id={s.id} d={s.props} />
        </ShotSpan>
      ))}
      <FilmCaptions cut={cut} />
    </FilmFrame>
  )
}
