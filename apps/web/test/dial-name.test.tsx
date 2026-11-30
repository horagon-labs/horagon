// The dial flight's names (M3, app/globals.css): a board row's dial and the game screen's face
// wear one view-transition name per game, the row is a plain link (a soft navigation would not
// fire a cross-document view transition), and no other dial is named. The browser's side, the
// flight itself, is test/e2e/dial-flight.spec.ts.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { dialName } from '../components/chrono/dial-look'
import { DialRow } from '../components/chrono/dial-row'
import { GameLoading, GameScreen, NoGame } from '../components/chrono/game-screen'
import { MiniDial } from '../components/chrono/mini-dial'
import { boardModel } from '../lib/chrono/board'
import { detail, game, history, market, NOW } from '../lib/chrono/fixtures'
import { gameDial } from '../lib/chrono/game'

const named = (html: string) => [...html.matchAll(/style="--vt:([^";]+)"/g)].map((m) => m[1])

describe('dialName', () => {
  it('names a game id as it is, one ident per game', () => {
    expect(dialName('nba-401910002')).toBe('dial-nba-401910002')
    expect(dialName('nba-401910002')).not.toBe(dialName('nba-401910003'))
  })

  it('turns any character an ident cannot hold into _, so the value never leaves the property', () => {
    expect(dialName('nba-1;color:red')).toBe('dial-nba-1_color_red')
    expect(dialName('x y"z')).toMatch(/^dial-[\w-]+$/)
  })
})

describe('the named dials', () => {
  it("a board row: a plain link to the game, its dial named for the game's id", () => {
    const g = game()
    const [item] = boardModel([g], undefined, NOW, []).list
    if (!item) throw new Error('the fixture game is listed')
    const html = renderToStaticMarkup(<DialRow item={item} now={NOW} />)
    expect(html).toMatch(new RegExp(`^<a [^>]*href="/game/${g.id}"`))
    expect(named(html)).toEqual([dialName(g.id)])
    expect(html).toMatch(/<svg [^>]*style="--vt:[^"]+"[^>]*class="dial-mini /)
  })

  it('the game screen names its one face; loading, no game and a bare MiniDial name none', () => {
    const g = detail()
    const html = renderToStaticMarkup(
      <GameScreen
        game={g}
        history={history()}
        dial={gameDial(game(), market(), NOW - 3_730, null, NOW)}
        now={NOW}
        stale={false}
        crown={null}
        positionCard={null}
      />,
    )
    expect(named(html)).toEqual([dialName(g.id)])
    expect(named(renderToStaticMarkup(<GameLoading stale={false} />))).toEqual([])
    expect(named(renderToStaticMarkup(<NoGame />))).toEqual([])
    expect(
      named(renderToStaticMarkup(<MiniDial price={0.6} timeLeft={0.5} state="live" />)),
    ).toEqual([])
  })
})
