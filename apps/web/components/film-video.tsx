'use client'
// The pitch film's player (components/pitch-film.tsx): the browser's own <video> with its native
// controls, plus one large play mark over the poster, drawn as the product's dial ring, because the
// native control bar is small and sits at the poster's foot where a first visitor may not look. The
// mark only calls play() and steps aside for good once the film has played; every other control
// stays the browser's. Without JS the native controls work as they are.
import { useRef, useState } from 'react'
import { Glyph } from './glyph'

export function FilmVideo({
  src,
  poster,
  captions,
  label,
}: {
  src: string
  poster: string
  captions: string
  label: string
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [started, setStarted] = useState(false)
  return (
    <div className="relative">
      {/* width/height and aspect-video reserve the 16:9 box before the poster lands: no shift. */}
      <video
        ref={video}
        controls
        preload="none"
        playsInline
        poster={poster}
        width={1280}
        height={720}
        aria-label={label}
        className="aspect-video h-auto w-full rounded-card border border-rule-faint bg-surface-sunk"
        onPlay={() => setStarted(true)}
        data-film-video
      >
        <source src={src} type="video/mp4" />
        <track kind="captions" src={captions} srcLang="en" label="English" />
        <a href={src}>Download the film (MP4)</a>
      </video>
      {!started && (
        <button
          type="button"
          onClick={() => {
            setStarted(true)
            void video.current?.play()
          }}
          aria-label={`Play ${label}`}
          className="group absolute inset-0 grid place-items-center rounded-card"
          data-film-play
        >
          <span className="grid size-16 place-items-center rounded-full border-2 border-ink bg-surface text-brass shadow-sm transition-transform duration-150 group-hover:scale-105 group-active:scale-95 motion-reduce:transition-none sm:size-20">
            <Glyph name="play" className="translate-x-0.5 text-[1.75rem] sm:text-[2rem]" />
          </span>
        </button>
      )}
    </div>
  )
}
