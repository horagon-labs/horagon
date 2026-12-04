// The pitch film on / (components/pitch-film.tsx): served from this site, loads nothing but its
// poster with the page, carries captions, and dates its numbers.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FILM, FILM_LEAD, PitchFilm } from '../components/pitch-film'

const PUBLIC = join(__dirname, '..', 'public')
const html = renderToStaticMarkup(<PitchFilm />)

describe('the pitch film', () => {
  it('every file it names is served from this site, and is there', () => {
    for (const path of [FILM.src, FILM.poster, FILM.captions]) {
      expect(path.startsWith('/film/')).toBe(true)
      expect(existsSync(join(PUBLIC, path))).toBe(true)
    }
    // A web encode, not the master render: the page must not hand out a 38 MB file.
    expect(statSync(join(PUBLIC, FILM.src)).size).toBeLessThan(16_000_000)
    expect(readFileSync(join(PUBLIC, FILM.captions), 'utf8').startsWith('WEBVTT')).toBe(true)
  })

  it('loads only its poster with the page, from this origin', () => {
    expect(html).toContain('preload="none"')
    expect(html).toContain(`poster="${FILM.poster}"`)
    expect(html).toContain('<track kind="captions"')
    // No embedded player: every src on the element is same-origin.
    for (const m of html.matchAll(/\ssrc="([^"]+)"/g)) expect(m[1]?.startsWith('/')).toBe(true)
    expect(html).not.toMatch(/<iframe/)
  })

  it('reserves its 16:9 box before anything loads', () => {
    expect(html).toContain('width="1280"')
    expect(html).toContain('height="720"')
    expect(html).toContain('aspect-video')
  })

  it('dates its numbers and names the voice', () => {
    expect(FILM_LEAD).toContain(`as of ${FILM.asOf}`)
    expect(html).toContain('ElevenLabs')
  })
})

describe('the play mark', () => {
  it('sits over the poster with a name, until the film plays', () => {
    expect(html).toMatch(
      /<button type="button" aria-label="Play the Horagon pitch film, 2 minutes 54 seconds"/,
    )
    expect(html).toContain('/glyphs.svg#play')
  })
})
