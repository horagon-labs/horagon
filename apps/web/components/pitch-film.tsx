// The pitch film on / (2026-12-04). A judge, like most first visitors, opens the site before the
// repo or the submission, so the 2:54 film sits right under the first screen while nothing is on the
// court, and after the live board while a market is open (the game itself is the better demo then).
// Served from this site (public/film), never an embedded player: no request to another origin and no
// cookie, as the footer says (site-footer.tsx, test/e2e/trust.spec.ts). preload="none": only the
// poster, the film's own first frame, loads with the page; the film starts on play. Native controls
// and a captions track from the film's own subtitles; one small client island (film-video.tsx)
// draws the play mark.
// The film was cut on one day; its numbers are dated beside it, so they are never read as live.

import { FilmVideo } from './film-video'
import { Glyph } from './glyph'

export const FILM = {
  src: '/film/horagon-pitch.mp4',
  poster: '/film/horagon-pitch-poster.webp',
  captions: '/film/horagon-pitch.en.vtt',
  /** 173.5 s (ffprobe of the served file). */
  length: '2:54',
  spokenLength: '2 minutes 54 seconds',
  /** The ET day its numbers were read. */
  asOf: 'Dec 3 ET',
  technical: 'https://youtu.be/-mc4UxOnc6A',
  technicalLength: '4:36',
} as const

export const FILM_EYEBROW = `The film · ${FILM.length}`
export const FILM_TITLE = 'Horagon in under three minutes'
export const FILM_LEAD = `A close game, a pool that thins with the clock, and a result anyone can check. The film's numbers are as of ${FILM.asOf}; the counts on this page are live.`
export const FILM_FACTS = 'Served from this site · captions · voice and music: ElevenLabs'

// Ink among muted words is under 3:1 against them, so links are underlined too (review §3.3).
const LINK = 'inline-flex min-h-11 items-center gap-1 text-13 text-ink underline underline-offset-4'

export function PitchFilm({ className = '' }: { className?: string }) {
  return (
    <section
      aria-labelledby="film-title"
      className={`mb-8 lg:grid lg:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] lg:items-start lg:gap-x-12 ${className}`}
      data-film
    >
      <div className="mb-3 lg:mb-0 lg:pt-1">
        <p className="ledger text-12 tracking-[0.08em] text-ink-muted uppercase">{FILM_EYEBROW}</p>
        <h2 id="film-title" className="mt-1 text-title font-medium text-balance text-ink">
          {FILM_TITLE}
        </h2>
        <p className="mt-2 max-w-[60ch] text-14 text-pretty text-ink-muted">{FILM_LEAD}</p>
        <p className="ledger mt-2 text-12 text-ink-muted">{FILM_FACTS}</p>
        <a
          href={FILM.technical}
          target="_blank"
          rel="noreferrer"
          className={LINK}
          data-film-technical
        >
          Technical film, {FILM.technicalLength}, on YouTube
          <Glyph name="arrow-out" />
        </a>
      </div>
      <FilmVideo
        src={FILM.src}
        poster={FILM.poster}
        captions={FILM.captions}
        label={`the Horagon pitch film, ${FILM.spokenLength}`}
      />
    </section>
  )
}
