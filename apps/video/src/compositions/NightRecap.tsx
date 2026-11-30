// A night's recap, 32 s at 1080×1920: every NBA game of the ET date as a small face whose needle
// falls from the winner's opening price to the winner's low; upsets marked by an outlined tag and
// the word, never colour alone; the night's hero (the same rule, over this night) falling and
// climbing back; the record line; who moved the prices; the end card.
import { useCurrentFrame, useVideoConfig } from 'remotion'
import { captionsOf } from '../captions'
import { Captions } from '../components/Captions'
import { EndCard } from '../components/EndCard'
import { Face } from '../components/Face'
import { type AudioProps, Frame } from '../components/Frame'
import { HeroFace } from '../components/HeroFace'
import { LongId } from '../components/LongId'
import { enter, springAt } from '../components/motion'
import { Scene } from '../components/Scene'
import {
  cellLines,
  DISCLOSURE_HEAD,
  gameEyebrow,
  nightDisclosure,
  RECAP_FACES_HEAD,
  readLine,
  recapTitle,
  recordLines,
  upsetRule,
} from '../copy'
import { END_LINE, recapScript } from '../script'
import { gameOf, nightOf, pathOf, type StoryGame, story } from '../story'
import { C, FONT, MACHINE } from '../theme'
import { RECAP, toFrame } from '../timeline'

export type NightRecapProps = {
  /** The ET date, YYYY-MM-DD, of a snapshotted night. */
  date: string
  audio?: AudioProps
}

const column = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 72,
} as const

function Cell(p: { g: StoryGame; at: number; size: number }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const g = p.g
  const shown = enter(frame, p.at, fps, 420)
  const fall = springAt(frame, p.at + Math.round(fps * 0.5), fps)
  const open = g.winnerOpenedBps === null ? null : g.winnerOpenedBps / 10_000
  const prob = open === null || !g.low ? null : open + (g.low.prob - open) * fall
  const lines = cellLines(g)
  const tagIn = enter(frame, p.at + Math.round(fps * 1.1), fps, 240)
  const upset = g.upset === true
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 8,
        opacity: shown,
        transform: `translateY(${(1 - shown) * 16}px)`,
      }}
    >
      <Face size={p.size} prob={prob} open={open} density="mini" />
      <div style={{ ...MACHINE, fontSize: 27, color: C.ink, marginTop: 4 }}>{lines.score}</div>
      <div style={{ ...MACHINE, fontSize: 21, color: C.muted, whiteSpace: 'nowrap' }}>
        {lines.low}
      </div>
      <div style={{ height: 40, display: 'flex', alignItems: 'center', opacity: tagIn }}>
        {lines.tag && (
          <div
            style={{
              fontFamily: FONT.product,
              fontWeight: 500,
              fontSize: 22,
              color: C.ink,
              // An upset is an outlined tag with its word; the rest are plain words.
              border: upset ? `2px solid ${C.ink}` : '2px solid transparent',
              borderRadius: 999,
              padding: '4px 16px',
            }}
          >
            {lines.tag}
          </div>
        )}
      </div>
    </div>
  )
}

export function NightRecap(p: NightRecapProps) {
  const n = nightOf(p.date)
  if (!n.hero) throw new Error(`no finished game on ET ${p.date}`)
  const hero = gameOf(n.hero)
  const path = pathOf(hero.id)
  const track = captionsOf(recapScript(p.date))
  const title = recapTitle(n)
  const rec = recordLines(n, story.record)
  const [mine, fans] = nightDisclosure(n)
  const span = (ms: number) => toFrame(ms - RECAP.hero[0])
  const timing = {
    start: span(RECAP.hero[0] + 300),
    low: span(RECAP.hero[0] + 3400),
    leave: span(RECAP.hero[0] + 4600),
    final: span(RECAP.hero[1] - 1900),
    pin: span(RECAP.hero[1] - 1600),
  }
  const cols = 3
  const faceSize = n.games.length > 9 ? 176 : 220
  return (
    <Frame audio={p.audio}>
      <Scene span={RECAP.title}>
        <div style={{ ...column, gap: 28 }}>
          <div
            style={{
              ...MACHINE,
              fontSize: 30,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: C.muted,
            }}
          >
            {title.eyebrow}
          </div>
          <div
            style={{
              fontFamily: FONT.product,
              fontWeight: 500,
              fontSize: 180,
              lineHeight: 0.98,
              letterSpacing: '-0.02em',
            }}
          >
            {title.title}
          </div>
          <div style={{ fontFamily: FONT.product, fontSize: 48, color: C.ink }}>{title.sub}</div>
        </div>
      </Scene>
      <Scene span={RECAP.faces}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            padding: '90px 56px 0',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 18,
          }}
        >
          <div
            style={{
              fontFamily: FONT.product,
              fontWeight: 500,
              fontSize: 56,
              letterSpacing: '-0.01em',
            }}
          >
            {RECAP_FACES_HEAD}
          </div>
          <div style={{ ...MACHINE, fontSize: 26, color: C.muted }}>{upsetRule()}</div>
          <div
            style={{
              marginTop: 18,
              display: 'grid',
              gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
              columnGap: 24,
              rowGap: 14,
              width: '100%',
            }}
          >
            {n.games.map((g, i) => (
              <Cell key={g.id} g={g} at={toFrame(300 + i * 90)} size={faceSize} />
            ))}
          </div>
        </div>
      </Scene>
      <Scene span={RECAP.hero}>
        <div style={{ ...column, justifyContent: 'flex-start', paddingTop: 150, gap: 40 }}>
          <div
            style={{
              ...MACHINE,
              fontSize: 30,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: C.muted,
            }}
          >
            {`Lowest of the night · ${gameEyebrow(hero)}`}
          </div>
          <HeroFace game={hero} path={path} timing={timing} size={800} s={1} />
        </div>
      </Scene>
      <Scene span={RECAP.record}>
        <div style={{ ...column, gap: 24 }}>
          <div
            style={{
              fontFamily: FONT.product,
              fontVariantNumeric: 'tabular-nums',
              fontWeight: 500,
              fontSize: 200,
              lineHeight: 1,
              letterSpacing: '-0.02em',
            }}
          >
            {rec.big}
          </div>
          <div style={{ fontFamily: FONT.product, fontWeight: 500, fontSize: 64 }}>{rec.head}</div>
          <div
            style={{
              fontFamily: FONT.product,
              fontSize: 36,
              color: C.muted,
              textAlign: 'center',
              maxWidth: 860,
              textWrap: 'balance',
            }}
          >
            {rec.sub}
          </div>
          <div style={{ ...MACHINE, fontSize: 26, color: C.ink, marginTop: 30 }}>{rec.all}</div>
          <div style={{ ...MACHINE, fontSize: 22, color: C.muted }}>
            {readLine(story.record.source)}
          </div>
        </div>
      </Scene>
      <Scene span={RECAP.disclosure}>
        <div style={{ ...column, alignItems: 'flex-start', gap: 40 }}>
          <div
            style={{
              fontFamily: FONT.product,
              fontWeight: 500,
              fontSize: 76,
              lineHeight: 1.08,
              letterSpacing: '-0.015em',
              textWrap: 'balance',
            }}
          >
            {DISCLOSURE_HEAD}
          </div>
          <div style={{ ...MACHINE, fontSize: 34, lineHeight: 1.5 }}>
            <div>{mine}</div>
            <div>{fans}</div>
          </div>
          <LongId
            label="Wallet"
            value={story.agentWallet}
            perRow={6}
            fontSize={30}
            labelWidth={140}
            tone="muted"
          />
        </div>
      </Scene>
      <Scene span={RECAP.end} last>
        <EndCard at={0} scale={1} />
      </Scene>
      <Captions track={track} bottom={120} width={940} size={42} skip={[END_LINE]} />
    </Frame>
  )
}
