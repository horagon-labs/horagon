import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { boardGlyphs } from '../components/board-glyphs'
import { DialRow } from '../components/chrono/dial-row'
import { NightDial } from '../components/chrono/night-dial'
import { boardItem, itemFacts, itemLabel, listOrder } from '../lib/chrono/board'
import { evening, game, market, NOW, portfolio, position } from '../lib/chrono/fixtures'
import { keyStep } from '../lib/chrono/keys'

const held = portfolio([position()])
const items = evening()
  .map((g) => boardItem(g, held, NOW))
  .sort(listOrder)

const night = (over: Partial<Parameters<typeof NightDial>[0]> = {}) =>
  renderToStaticMarkup(
    <NightDial
      items={items}
      now={NOW}
      selectedId={null}
      onSelect={() => {}}
      emptyText="No NBA games in the next 24 hours."
      {...over}
    />,
  )

/** The sr-only options in document order, as [id suffix, selected, text]. */
const options = (html: string) =>
  [
    ...html.matchAll(
      /id="[^"]*-(\d+)" role="option" tabindex="-1" aria-selected="(true|false)" class="sr-only">([^<]*)</g,
    ),
  ].map((m) => [Number(m[1]), m[2] === 'true', m[3] ?? ''] as const)

describe('keyStep (spec 2.6)', () => {
  it('moves a slider one step on arrows, three on PageUp/PageDown, to the ends on Home/End', () => {
    expect(keyStep('ArrowUp', 2, 8, 'slider')).toBe(3)
    expect(keyStep('ArrowRight', 2, 8, 'slider')).toBe(3)
    expect(keyStep('ArrowDown', 2, 8, 'slider')).toBe(1)
    expect(keyStep('ArrowLeft', 2, 8, 'slider')).toBe(1)
    expect(keyStep('PageUp', 2, 8, 'slider')).toBe(5)
    expect(keyStep('PageDown', 2, 8, 'slider')).toBe(0)
    expect(keyStep('Home', 5, 8, 'slider')).toBe(0)
    expect(keyStep('End', 0, 8, 'slider')).toBe(7)
  })

  it('walks a list down or right, clamps at both ends, and ignores other keys', () => {
    expect(keyStep('ArrowDown', 0, 3, 'list')).toBe(1)
    expect(keyStep('ArrowUp', 0, 3, 'list')).toBe(0)
    expect(keyStep('ArrowRight', 2, 3, 'list')).toBe(2)
    expect(keyStep('PageUp', 0, 3, 'list')).toBeNull()
    expect(keyStep('a', 0, 3, 'list')).toBeNull()
    expect(keyStep('ArrowDown', 0, 0, 'list')).toBeNull()
  })
})

describe('itemLabel (spec 2.6)', () => {
  it('reads the score, the dial sentence and your position', () => {
    expect(itemLabel(boardItem(game(), held, NOW))).toBe(
      'MEM 78, CLE 84. CLE to win, 77%, model 74%, open until our first read of the final. You hold a position',
    )
  })

  it('reads a game without a market as not open yet', () => {
    const phx = items.find((i) => i.id === 'nba-401810004')
    expect(phx && itemLabel(phx)).toBe(
      'DEN at PHX. PHX to win, no price yet, model 44%, market opens 60 min before tip-off',
    )
  })
})

describe('NightDial (spec 3.2, 4.1)', () => {
  it('hides the picture and lists every arc for screen readers, by closing time', () => {
    const html = night()
    expect(html).toContain('role="listbox"')
    expect(html).toContain('<svg viewBox="0 0 200 200" aria-hidden="true"')
    const opts = options(html)
    expect(opts.map((o) => o[0])).toEqual([0, 1, 2, 3, 4])
    expect(opts.map((o) => o[2].split('.')[0])).toEqual([
      'BOS 101, MIL 99',
      'MEM 78, CLE 84',
      'NYK 44, ATL 47',
      'DEN at PHX',
      'LAL at SAC',
    ])
    expect(html).toMatch(/aria-activedescendant="[^"]*-0"/)
  })

  it('marks the selected game in the list and puts its summary in the middle', () => {
    const html = night({ selectedId: 'nba-401810002' })
    expect(options(html).map((o) => o[1])).toEqual([false, false, true, false, false])
    expect(html).toMatch(/aria-activedescendant="[^"]*-2"/)
    expect(html).toContain('>NYK\u00a0@\u00a0ATL<')
    expect(html).toContain('Open until we read the final')
  })

  it('summarises the game that closes soonest when nothing is selected', () => {
    const html = night()
    expect(html).toContain('>BOS\u00a0@\u00a0MIL<')
    expect(html).toContain('>41%<')
    expect(html).toContain('>MIL to win<')
  })

  it('passes over a game halted at the final buzzer for one that still trades (R1)', () => {
    const buzzer = evening().map((g) =>
      g.id === 'nba-401810003'
        ? {
            ...g,
            status: 'final' as const,
            markets: [market({ ...g.markets[0], status: 'halted' })],
          }
        : g,
    )
    const html = night({ items: buzzer.map((g) => boardItem(g, undefined, NOW)) })
    expect(html).toContain('>MEM\u00a0@\u00a0CLE<')
    expect(html).toContain('>CLE to win<')
    expect(html).not.toContain('>BOS\u00a0@\u00a0MIL<')
    // Its arc reads closed in ash, never the amber of an emergency halt.
    expect(html).not.toContain('stroke-amber-400')
  })

  it('draws one arc per segment on its ring, open markets live and the rest muted', () => {
    const html = night()
    // The past is thin (1.5), never faded (review §4.4).
    expect(html).toMatch(/stroke-width="1.5" class="stroke-live"/)
    expect(html).not.toContain('opacity-')
    expect(html).toMatch(/stroke-dasharray="2 2.5" class="stroke-ash-400"/)
    expect(html).not.toContain('lume')
    expect(html).toMatch(/data-id="nba-401810001" data-ring="1"/)
    expect(html).toContain('data-id="nba-401810004"')
    expect(html).toContain('data-now')
  })

  it('gives every arc a full-ring transparent hit path and keeps the visible arc inert', () => {
    const html = night()
    const paths = html.match(/<path [^>]*>/g) ?? []
    const hits = paths.filter((t) => t.includes('data-hit'))
    const visible = paths.filter(
      (t) => t.includes('stroke-dasharray') || t.includes('class="stroke-'),
    )
    expect(hits.length).toBeGreaterThan(0)
    for (const t of hits) {
      expect(t).toContain('stroke-width="7"')
      expect(t).toContain('stroke="transparent"')
      expect(t).toMatch(/data-id="nba-\d+"/)
    }
    expect(visible).toHaveLength(hits.length)
    for (const t of visible) expect(t).toContain('pointer-events="none"')
  })

  it('keeps the now hand off the centre readout', () => {
    const html = night()
    const line = html.match(/<line [^>]*data-now[^>]*>/)?.[0] ?? ''
    const num = (a: string) => Number(line.match(new RegExp(`${a}="([^"]+)"`))?.[1])
    expect(Math.hypot(num('x1') - 100, num('y1') - 100)).toBeCloseTo(33, 2)
    expect(html).not.toMatch(/<circle [^>]*r="3"/)
    expect(html).toMatch(/<circle [^>]*r="33"[^>]*data-hub|<circle [^>]*data-hub[^>]*r="33"/)
    expect(html).toContain('max-w-[32%]')
  })

  it('shows the empty line and no options without games (spec 4.4)', () => {
    const html = night({ items: [] })
    expect(html).toContain('No NBA games in the next 24 hours.')
    expect(options(html)).toEqual([])
    expect(html).not.toContain('aria-activedescendant')
  })

  it('draws the stale line on the bezel only while polls fail (spec 4.4)', () => {
    expect(night({ stale: true })).toContain('data-stale')
    expect(night()).not.toContain('data-stale')
  })

  // Slice 7 refix 2: the games past the 8th ring were counted as "+3" under "NYK to win 67%",
  // the shape of C20's "+2 since open", on a board whose NYK row said "−12 since open". A signed
  // number on / means a move since open and nothing else (one meaning per glyph; spec §1: no
  // price move the record does not show), so those games are in the rows only.
  it('writes no signed count for the games past the 8th ring: they are in the rows only', () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      boardItem(game({ id: `g${i}` }), undefined, NOW),
    )
    const html = night({ items: many })
    // Eight arcs, eight options; the two past the 8th ring are not on the dial.
    expect(options(html)).toHaveLength(8)
    expect(html).not.toContain('data-overflow')
    // Nothing the dial shows (its sr-only options aside) is a signed number.
    const shown = html
      .replace(/<div [^>]*role="option"[^>]*>[^<]*<\/div>/g, '')
      .replace(/<[^>]+>/g, ' ')
    expect(shown).toContain('77%')
    expect(shown).not.toMatch(/[+−]\s*\d/)
  })

  // Slice 7 refix 1: in S3/S4 (11 games, 8 rings) the readout ran past the hub ring at 375.
  describe('keeps the readout inside the hub ring', () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      boardItem(game({ id: `g${i}` }), undefined, NOW),
    )
    const html = night({ items: many })
    const words =
      html.match(/<div [^>]*data-readout-words[^>]*>([\s\S]*?)<\/div><\/div>/)?.[1] ?? ''

    it("ends the readout on the state line, the dial's last word", () => {
      expect(words).toMatch(
        /<span class="hidden [^"]*font-mono[^"]*">Open until we read the final<\/span>$/,
      )
    })

    it('sizes the readout by the dial, not the viewport: the state line only on the 26rem dial', () => {
      // The dial is a size container, so its readout reads the dial's own width.
      expect(html).toMatch(/role="listbox"[^>]*class="[^"]*@container/)
      // The two-line state line fits the 26rem (lg) hub only; the rows carry its words below it.
      expect(words).toMatch(
        /<span class="hidden [^"]*@min-\[26rem\]:block[^"]*">Open until we read the final<\/span>/,
      )
      // S1 review: the full "Open until our first read of the final" ran to three lines here, an
      // orphan "final" over the ring; the short form wraps as two balanced lines.
      expect(words).not.toContain('first read')
      expect(words).toMatch(/<span class="hidden [^"]*text-balance[^"]*@min-\[26rem\]:block/)
      // The matchup from a 20rem dial (375: 343 px); under it the arc's label and the subject
      // name the team.
      expect(words).toMatch(
        /<span class="hidden [^"]*@min-\[20rem\]:block[^"]*"><bdi class="ledger ">MEM\u00a0@\u00a0CLE<\/bdi><\/span>/,
      )
      // The number keeps a 28 px line (not 32) and the lines no gap, so five fit the 26rem hub.
      expect(words).toMatch(/<span class="[^"]*font-mono text-24 leading-7[^"]*">77%<\/span>/)
      expect(html).not.toMatch(/class="[^"]*gap-[^"]*" data-readout-words/)
      // The number and whose chance it is show at every size; the 12 px lines keep a 14 px line,
      // so a three-line state line (overtime) fits the 26rem hub.
      expect(words).toMatch(/<span class="text-12 leading-3.5 text-brass-400">CLE to win<\/span>/)
      expect(words.match(/text-12 leading-3.5/g)).toHaveLength(3)
    })

    // Slice 7 refix 2: with no "+N" under it the lg readout centred 7 px lower, and its widest
    // line, the state line at the bottom ("tip-off in 14:57", 115 px), came to 0.5 px of the ring.
    it('lifts the 26rem readout 4 px, so its wide bottom line clears the ring', () => {
      expect(html).toMatch(
        /class="[^"]*max-w-\[32%\][^"]*@min-\[26rem\]:pb-2[^"]*" data-readout-words/,
      )
    })

    it('leaves the rest face as it was', () => {
      const rest = night({ items: [], rest: true, emptyText: 'The dial rests until Sat, Nov 28.' })
      expect(rest).toContain('max-w-[56%]')
      expect(rest).not.toContain('pb-2')
      expect(rest).toContain('>The dial rests until Sat, Nov 28.<')
      expect(rest).not.toContain('data-overflow')
    })
  })
})

describe('DialRow (spec 3.2)', () => {
  const cle = boardItem(game(), held, NOW)
  const row = renderToStaticMarkup(<DialRow item={cle} now={NOW} mark={boardGlyphs().entry} />)

  it('is one link to the game, named by its visible words and described by the facts (WCAG 2.5.3)', () => {
    expect(row).toContain('href="/game/nba-401810001"')
    // No aria-label: the name is the row's own text, so it starts with the words a sighted user
    // says to a voice control ("MEM @ CLE"), and the price is in it as shown.
    expect(row).not.toContain('aria-label')
    expect(row).toMatch(/^<a [^>]*><svg [^>]*aria-hidden="true"/)
    expect(row).toContain(
      '<span class="block truncate text-15 text-ivory-100"><bdi class="ledger ">MEM\u00a0@\u00a0CLE</bdi></span>',
    )
    // The described-by node holds whose chance, the price, the model, the state and your position.
    const id = row.match(/aria-describedby="([^"]+)"/)?.[1]
    expect(id).toBeTruthy()
    expect(row).toContain(`<span id="${id}" hidden="">${itemFacts(cle)}</span>`)
    expect(itemFacts(cle)).toBe(
      'CLE to win, 77%, model 74%, open until our first read of the final. You hold a position',
    )
    // The diamond is said by the description, not read as a glyph.
    expect(row).toContain(
      '<svg aria-hidden="true" class="glyph text-15 text-live"><use href="/glyphs.svg#entry"></use></svg>',
    )
  })

  it('shows the mini dial, the score, whose chance, the % in mono 19 px, the move, the close from sm and your diamond', () => {
    expect(row).toContain('viewBox="0 0 100 100"')
    expect(row).toContain(
      '<span class="whitespace-nowrap">CLE 84–78</span> · <span class="whitespace-nowrap">Q3 4:12</span>',
    )
    expect(row).toContain('data-subject="true">CLE to win</span>')
    // Live blue: this market trades now (first-screen spec W4).
    expect(row).toContain('font-mono text-19 tabular-nums text-live">77%')
    expect(row).not.toContain('¢')
    expect(row).toContain('+27 · opened 50%<span class="hidden sm:inline"> · closes by 10:10 PM ET')
    expect(row).not.toContain('closes in')
    expect(row).toContain('/glyphs.svg#entry')
  })

  it('shows the close while the market trades, and no time once it stopped', () => {
    const rowOf = (g: ReturnType<typeof game>) =>
      renderToStaticMarkup(<DialRow item={boardItem(g, held, NOW)} now={NOW} />)
    // Minutes from end_ts, the game still in play: the time stays.
    // In its last five minutes it counts down instead (review §10 item 9).
    const closing = game({ markets: [market({ endTs: NOW + 130 })] })
    expect(rowOf(closing)).toContain('>closes in 2:10<')
    expect(rowOf(closing)).not.toContain('closes by')
    // Halted at the final buzzer, then proposed: trading is over, and R5 says what comes next.
    for (const status of ['halted', 'proposed'] as const) {
      const html = rowOf(game({ status: 'final', markets: [market({ status })] }))
      expect(html).toContain('>result pending<')
      expect(html).not.toContain('closes by')
    }
    // Past end_ts with the game still in play, or halted mid-game: no time either.
    const late = rowOf(game({ markets: [market({ endTs: NOW - 60 })] }))
    expect(late).toContain('>trading closed<')
    expect(late).not.toContain('closes by')
    const halted = rowOf(game({ markets: [market({ status: 'halted' })] }))
    expect(halted).toContain('>trading halted<')
    expect(halted).not.toContain('closes by')
  })

  it('shows the tip-off, the model number and when it opens before a market exists (C19)', () => {
    const phx = items.find((i) => i.id === 'nba-401810004')
    const html = phx ? renderToStaticMarkup(<DialRow item={phx} now={NOW} />) : ''
    expect(html).toContain('>10:30 PM ET<')
    expect(html.replace(/<span id="[^"]+" hidden="">[^<]*<\/span>/, '')).not.toContain('tip-off')
    expect(html).toContain('44%<span class="font-sans text-12 text-ink-muted"> model</span>')
    expect(html).toContain('>opens in 22 min<')
    expect(html).not.toContain('—')
    expect(html).not.toContain('◆')
  })
})
