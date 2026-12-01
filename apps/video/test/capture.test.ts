import { describe, expect, it } from 'vitest'
import {
  blocked,
  cleanEdges,
  encodeArgs,
  framesDue,
  parseArgs,
  parseClock,
  reachedClock,
  refusal,
  resolveTarget,
  timelapseRate,
  toSteps,
  videoFilter,
  viewportOf,
} from '../scripts/capture-rules'

describe('parseArgs', () => {
  it('reads a shots run, with pnpm’s -- dropped', () => {
    expect(parseArgs(['--', '--shots', 'a.json', '--only', 'P1-04, T6-02', '--out', 'x'])).toEqual({
      mode: 'shots',
      shots: 'a.json',
      only: ['P1-04', 'T6-02'],
      out: 'x',
    })
    expect(parseArgs(['--shots', 'a.json'])).toMatchObject({ only: null, out: null })
  })

  it('reads a live run from a game clock to the final', () => {
    expect(
      parseArgs(['--live', 'nba-401910067', '--from-clock', 'Q4 5:00', '--until', 'final']),
    ).toEqual({
      mode: 'live',
      gameId: 'nba-401910067',
      from: { clock: { period: 4, secs: 300 } },
      until: { final: true },
      tailSec: 20,
      shot: null,
      shots: null,
      scrollTo: null,
      api: 'https://www.horagon.xyz',
      out: null,
    })
  })

  it('reads a live run over a window of UTC time', () => {
    const a = parseArgs([
      '--live',
      'nba-401910067',
      '--from-time',
      '2026-12-01T05:59:50Z',
      '--until',
      '2026-12-01T06:01:30Z',
      '--tail',
      '0',
      '--scroll-to',
      'Resolution block',
      '--api',
      'https://www.horagon.xyz/',
    ])
    expect(a).toMatchObject({
      from: { time: Date.parse('2026-12-01T05:59:50Z') },
      until: { time: Date.parse('2026-12-01T06:01:30Z') },
      tailSec: 0,
      scrollTo: 'Resolution block',
      api: 'https://www.horagon.xyz',
    })
  })

  it('refuses what it cannot run', () => {
    expect(() => parseArgs([])).toThrow(/--shots/)
    expect(() => parseArgs(['--shots'])).toThrow(/needs a value/)
    expect(() => parseArgs(['--shots', 'a', '--shots', 'b'])).toThrow(/twice/)
    expect(() => parseArgs(['--shots', 'a', '--fps', '60'])).toThrow(/unknown flag --fps/)
    expect(() => parseArgs(['--shots', 'a', '--from-clock', 'Q4 5:00'])).toThrow(
      /belongs to --live/,
    )
    expect(() => parseArgs(['--live', 'NOP@SAC', '--from-clock', 'Q4 5:00'])).toThrow(/game id/)
    expect(() => parseArgs(['--live', 'nba-1'])).toThrow(/one of/)
    expect(() =>
      parseArgs([
        '--live',
        'nba-1',
        '--from-clock',
        'Q4 5:00',
        '--from-time',
        '2026-12-01T00:00:00Z',
      ]),
    ).toThrow(/one of/)
    expect(() => parseArgs(['--live', 'nba-1', '--from-clock', 'Q4 5:00', '--tail', '-1'])).toThrow(
      /--tail/,
    )
    expect(() => parseArgs(['--live', 'nba-1', '--from-time', '2026-12-01 05:00'])).toThrow(
      /UTC time/,
    )
    expect(() =>
      parseArgs([
        '--live',
        'nba-1',
        '--from-time',
        '2026-12-01T06:00:00Z',
        '--until',
        '2026-12-01T05:00:00Z',
      ]),
    ).toThrow(/not after/)
    expect(() => parseArgs(['--live', 'nba-1', '--from-clock', 'Q4 5:00', '--only', 'x'])).toThrow(
      /--only belongs to --shots/,
    )
  })
})

describe('the game clock', () => {
  it('parses quarters and overtimes', () => {
    expect(parseClock('Q4 5:00')).toEqual({ period: 4, secs: 300 })
    expect(parseClock(' q1 12:00 ')).toEqual({ period: 1, secs: 720 })
    expect(parseClock('Q4 0:00')).toEqual({ period: 4, secs: 0 })
    expect(parseClock('OT 2:00')).toEqual({ period: 5, secs: 120 })
    expect(parseClock('OT2 0:30')).toEqual({ period: 6, secs: 30 })
  })

  it('refuses what is not a clock', () => {
    for (const bad of ['Q5 1:00', 'Q4 5', 'Q4 5:60', 'Q4 12:01', 'OT 5:01', '4th 5:00', ''])
      expect(() => parseClock(bad)).toThrow()
  })

  it('fires once the game reaches the clock, never early', () => {
    const at = parseClock('Q4 5:00')
    const g = (status: string, period: number, clockSecs: number | null) => ({
      status,
      period,
      clockSecs,
    })
    expect(reachedClock(g('scheduled', 0, null), at)).toBe(false)
    expect(reachedClock(g('live', 3, 10), at)).toBe(false)
    expect(reachedClock(g('live', 4, 301), at)).toBe(false)
    expect(reachedClock(g('live', 4, null), at)).toBe(false)
    expect(reachedClock(g('live', 4, 300), at)).toBe(true)
    expect(reachedClock(g('live', 4, 12), at)).toBe(true)
    expect(reachedClock(g('live', 5, 290), at)).toBe(true)
    expect(reachedClock(g('final', 4, null), at)).toBe(true)
  })
})

describe('the refusal rule', () => {
  it('refuses any action that names a wallet, signing, 18 or age', () => {
    for (const a of [
      { click: 'Get a play wallet' },
      { hover: 'Set up wallet' },
      { click: 'css:dialog[aria-labelledby="age-gate-title"] input' },
      { click: 'I am 18 or older' },
      { press: 'Sign and send' },
      { seed: 'apps/web/test/e2e/seed.ts seedWallet' },
      { click: { text: 'Confirm age' } },
      { tick: '18+' },
    ])
      expect(refusal(a), JSON.stringify(a)).not.toBeNull()
  })

  it('lets reading, scrolling and hovering elsewhere through', () => {
    for (const a of [
      { load: 'twice (warm)' },
      { waitForText: 'No fan trades · our bot 29 · fans 0' },
      { scrollTo: 'the dial and the activity line under it' },
      { hover: 'the "Low" moment chip' },
      { scrollTo: 'How it paces itself' },
      { emulateMedia: 'print' },
      { holdFrameSec: 3 },
      { waitForText: 'Moments of last night' },
    ])
      expect(refusal(a), JSON.stringify(a)).toBeNull()
  })

  it('stops a shot whose actions hold a refused one', () => {
    expect(() => toSteps([{ load: 'once' }, { click: 'Get a play wallet' }])).toThrow(/refused/)
    expect(() => toSteps([{ teleport: 'home' }])).toThrow(/cannot run/)
  })
})

describe('shot actions', () => {
  it('maps the shot list’s actions to steps', () => {
    expect(
      toSteps([
        { recordFrom: 'navigate' },
        { load: 'twice (warm)' },
        { waitForText: 'Tonight' },
        { scrollTo: 'the printed foot' },
        { hover: 'the "Low" moment chip' },
        { emulateMedia: 'print' },
        { holdFrameSec: 2 },
        { still: true },
        { push: 'slow, 4% over the shot' },
      ]),
    ).toEqual([
      { kind: 'recordFrom' },
      { kind: 'load', times: 2 },
      { kind: 'waitForText', text: 'Tonight' },
      { kind: 'scrollTo', target: { css: '[data-print-sheet]' } },
      { kind: 'hover', target: { css: 'label[data-chip="low"]' } },
      { kind: 'emulateMedia', media: 'print' },
      { kind: 'hold', sec: 2 },
      { kind: 'edit', note: 'push slow, 4% over the shot: left to the edit' },
    ])
    expect(toSteps([{ navigate: 'now' }, { record: 'start' }])).toEqual([
      { kind: 'navigate' },
      { kind: 'record' },
    ])
  })

  it('resolves targets', () => {
    expect(resolveTarget('css:#tonight')).toEqual({ css: '#tonight' })
    expect(resolveTarget('text: Limits')).toEqual({ text: 'Limits' })
    expect(resolveTarget('[data-who-moved]')).toEqual({ css: '[data-who-moved]' })
    expect(resolveTarget('the "Final" moment chip')).toEqual({ text: 'Final' })
    expect(resolveTarget('How it paces itself')).toEqual({ text: 'How it paces itself' })
    expect(resolveTarget('the dial and the activity line under it')).toEqual({
      css: '[role="img"][data-state]',
      to: '[data-dial-legend]',
    })
  })

  it('captures only production site clips with a viewport and a length', () => {
    const base = {
      id: 'X',
      kind: 'site-clip',
      url: 'https://www.horagon.xyz/agent',
      viewport: { css: [1536, 864] as [number, number], scale: 1.25 },
      durationSec: 5,
    }
    expect(blocked(base)).toBeNull()
    expect(blocked({ ...base, kind: 'live-clip' })).toMatch(/not a site-clip/)
    expect(blocked({ ...base, url: 'https://www.horagon.xyz/game/{{live_game_id}}' })).toMatch(
      /placeholder/,
    )
    expect(blocked({ ...base, url: 'http://127.0.0.1:<E2E_PORT+1>/game/x' })).toMatch(/placeholder/)
    expect(blocked({ ...base, url: 'http://127.0.0.1:3001/game/x' })).toMatch(/not production/)
    expect(blocked({ ...base, durationSec: 0 })).toMatch(/duration/)
    expect(viewportOf(base)).toEqual({
      viewport: { width: 1536, height: 864, scale: 1.25, mobile: false },
      frame: { width: 1920, height: 1080 },
    })
  })
})

describe('framing', () => {
  const o = { inTop: 57, inBottom: 683, maxY: 2000, keep: null }
  it('keeps the centred position when no edge slices a line', () => {
    expect(cleanEdges(300, { ...o, lines: [[400, 420]] })).toBe(300)
  })

  it('moves the least distance that clears both edges', () => {
    // A line from 350 to 370 is sliced by the top edge at 300 + 57 = 357.
    expect(cleanEdges(300, { ...o, lines: [[350, 370]] })).toBe(294)
    // And one at the bottom edge too.
    expect(
      cleanEdges(300, {
        ...o,
        lines: [
          [350, 370],
          [975, 995],
        ],
      }),
    ).toBe(293)
  })

  it('keeps the viewport top clear too, unless only that would move the kept span', () => {
    expect(cleanEdges(200, { ...o, lines: [[195, 205]] })).toBe(204)
    expect(cleanEdges(200, { ...o, lines: [[195, 205]], keep: [257, 883] })).toBe(200)
  })

  it('never lets the kept span leave the band, and gives up past its reach', () => {
    // The span fills the band exactly: the nearest clean edge trims it a little instead.
    expect(cleanEdges(300, { ...o, lines: [[350, 370]], keep: [357, 983] })).toBe(294)
    expect(cleanEdges(300, { ...o, lines: [[350, 370]], keep: [357, 983], reach: 4 })).toBe(300)
    expect(cleanEdges(300, { ...o, lines: [[0, 3000]], reach: 10 })).toBe(300)
  })
})

describe('encoding', () => {
  it('pads a phone viewport on the site’s surface and writes BT.709 yuv420p at 30 fps', () => {
    const vf = videoFilter({ width: 1920, height: 1080 })
    expect(vf).toContain('force_original_aspect_ratio=decrease')
    expect(vf).toContain('pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0xf7f6f2')
    expect(vf.endsWith('format=yuv420p')).toBe(true)
    const a = encodeArgs('out.mp4', { width: 1920, height: 1080 }, 'slow')
    expect(
      a.slice(a.indexOf('-c:v', a.indexOf('-vf')), a.indexOf('-c:v', a.indexOf('-vf')) + 2),
    ).toEqual(['-c:v', 'libx264'])
    expect(a).toContain('+faststart')
    expect(a[a.indexOf('-pix_fmt') + 1]).toBe('yuv420p')
    expect(a[a.indexOf('-r') + 1]).toBe('30')
    expect(a.at(-1)).toBe('out.mp4')
  })

  it('counts frames due by wall time and spreads a timelapse over its length', () => {
    expect(framesDue(0)).toBe(1)
    expect(framesDue(33)).toBe(1)
    expect(framesDue(34)).toBe(2)
    expect(framesDue(1000)).toBe(31)
    expect(timelapseRate(450, 15)).toBe(30)
    expect(timelapseRate(90, 15)).toBe(6)
    expect(() => timelapseRate(1, 15)).toThrow(/2 frames/)
  })
})
