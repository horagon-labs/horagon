// A scene: shown between two times, entering with out-expo and leaving with a 240 ms fade, so a
// change of scene is a change of state, never a cut that hides one.
import type { ReactNode } from 'react'
import { AbsoluteFill, Sequence, useCurrentFrame, useVideoConfig } from 'remotion'
import { toFrame } from '../timeline'
import { enter, leave } from './motion'

function Fade({ children, length }: { children: ReactNode; length: number }) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  const o = Math.min(enter(frame, 0, fps, 420), leave(frame, length, fps, 240))
  return <AbsoluteFill style={{ opacity: o }}>{children}</AbsoluteFill>
}

export function Scene(p: { span: readonly [number, number]; children: ReactNode; last?: boolean }) {
  const from = toFrame(p.span[0])
  const length = toFrame(p.span[1]) - from
  return (
    <Sequence from={from} durationInFrames={length} layout="none">
      {p.last ? (
        <AbsoluteFill>{p.children}</AbsoluteFill>
      ) : (
        <Fade length={length}>{p.children}</Fade>
      )}
    </Sequence>
  )
}
