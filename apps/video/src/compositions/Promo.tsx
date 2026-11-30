// The promo, in three frames (1080×1920, 1920×1080, 1080×1080): the user's question, the hero's
// face falling to the winner's low and climbing back to Final, who moved the price, the result
// checked on chain, and the end card. The hero is computed (rules.ts pickHero). Its length and
// every beat follow the recorded voice (promoScript, timeline.ts).
import { useVideoConfig } from 'remotion'
import { captionsOf } from '../captions'
import { Captions } from '../components/Captions'
import { CheckPanel } from '../components/CheckPanel'
import { EndCard } from '../components/EndCard'
import { Face } from '../components/Face'
import { type AudioProps, Frame, shapeOf } from '../components/Frame'
import { HeroFace } from '../components/HeroFace'
import { LongId } from '../components/LongId'
import { Scene } from '../components/Scene'
import {
  DISCLOSURE_HEAD,
  disclosureLines,
  engraving,
  faceCaption,
  gameEyebrow,
  LABEL,
} from '../copy'
import { END_LINE, HOOK, promoScript } from '../script'
import { heroGame, pathOf, story } from '../story'
import { C, FONT, MACHINE } from '../theme'
import { toFrame } from '../timeline'

export type PromoProps = {
  audio?: AudioProps
}

const center = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
} as const

export function Promo(p: PromoProps) {
  const { width, height } = useVideoConfig()
  const shape = shapeOf(width, height)
  const s = Math.min(width, height) / 1080
  const g = heroGame()
  const path = pathOf(g.id)
  const script = promoScript()
  const track = captionsOf(script)
  const scene = script.scenes
  const heroSpan = [scene.fall[0], scene.comeback[1]] as const
  const span = (ms: number) => toFrame(ms - heroSpan[0])
  const timing = {
    start: span(script.hero.start),
    low: span(script.hero.low),
    leave: span(script.hero.leave),
    final: span(script.hero.final),
    pin: span(script.hero.pin),
  }
  const faceSize = shape === 'tall' ? 860 : shape === 'wide' ? 720 : 470
  const pad = shape === 'tall' ? 72 : shape === 'wide' ? 120 : 64
  const [mine, nights] = disclosureLines(g, story.nights)
  return (
    <Frame audio={p.audio}>
      <Scene span={scene.hook}>
        <div style={{ ...center, padding: pad }}>
          <div
            style={{
              fontFamily: FONT.product,
              fontWeight: 500,
              fontSize: (shape === 'wide' ? 104 : shape === 'tall' ? 112 : 92) * s,
              lineHeight: 1.06,
              letterSpacing: '-0.015em',
              textAlign: 'center',
              textWrap: 'balance',
              maxWidth: (shape === 'wide' ? 1400 : 900) * s,
            }}
          >
            {HOOK}
          </div>
        </div>
      </Scene>
      <Scene span={heroSpan}>
        <div
          style={{
            ...center,
            gap: 40 * s,
            // Clear of the captions under it.
            paddingBottom: (shape === 'tall' ? 330 : shape === 'square' ? 90 : 60) * s,
          }}
        >
          <div
            style={{
              ...MACHINE,
              fontSize: 30 * s,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: C.muted,
              position: shape === 'tall' ? 'static' : 'absolute',
              top: 56 * s,
            }}
          >
            {gameEyebrow(g)}
          </div>
          <HeroFace
            game={g}
            path={path}
            timing={timing}
            size={faceSize * s}
            s={s}
            direction={shape === 'wide' ? 'row' : 'column'}
          />
        </div>
      </Scene>
      <Scene span={scene.disclosure}>
        <div style={{ ...center, padding: pad, gap: 40 * s, alignItems: 'flex-start' }}>
          <div
            style={{
              fontFamily: FONT.product,
              fontWeight: 500,
              fontSize: (shape === 'square' ? 64 : 76) * s,
              lineHeight: 1.08,
              letterSpacing: '-0.015em',
              textWrap: 'balance',
              maxWidth: (shape === 'wide' ? 1500 : 940) * s,
            }}
          >
            {DISCLOSURE_HEAD}
          </div>
          <div style={{ ...MACHINE, fontSize: 34 * s, lineHeight: 1.5, color: C.ink }}>
            <div>{mine}</div>
            <div>{nights}</div>
          </div>
          <LongId
            label={LABEL.wallet}
            value={story.agentWallet}
            perRow={shape === 'wide' ? 11 : 6}
            fontSize={30 * s}
            labelWidth={140 * s}
            tone="muted"
          />
        </div>
      </Scene>
      <Scene span={scene.check}>
        <div
          style={{
            ...center,
            padding: pad,
            // Lifted clear of the burned-in captions where the frame is short.
            paddingBottom: pad + (shape === 'square' ? 170 : shape === 'wide' ? 110 : 0) * s,
            flexDirection: 'row',
            gap: 96 * s,
          }}
        >
          {shape === 'wide' && (
            // The face the check is about: pinned at the result, its CloseIndex kept.
            <Face
              size={520 * s}
              prob={1}
              close={g.closed}
              caption={faceCaption(g.winner, true)}
              engraving={engraving(g)}
            />
          )}
          <CheckPanel
            game={g}
            at={0}
            s={shape === 'tall' ? 1.15 * s : shape === 'square' ? 0.86 * s : s}
            perRow={8}
            stacked={shape === 'tall'}
            width={(shape === 'wide' ? 1040 : 936) * s}
          />
        </div>
      </Scene>
      <Scene span={scene.end} last>
        <EndCard at={0} scale={(shape === 'square' ? 0.9 : 1) * s} />
      </Scene>
      <Captions
        track={track}
        bottom={(shape === 'tall' ? 150 : 48) * s}
        width={(shape === 'wide' ? 1500 : 940) * s}
        size={(shape === 'tall' ? 44 : 36) * s}
        skip={[HOOK, END_LINE]}
      />
    </Frame>
  )
}
