// /game/[id] on the server: an id the API says names no game (NOT_FOUND or INVALID_INPUT, lib/server/
// initial.ts `loadGame`) answers a real 404 through notFound(), never a 200 page. A read that
// failed or was late is not "missing": the page renders and the browser asks again.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => ({ connection: vi.fn(async () => {}) }))
const nav = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
}))
vi.mock('next/navigation', () => nav)
const server = vi.hoisted(() => ({ initialGame: vi.fn(), initialPractice: vi.fn() }))
vi.mock('../lib/server/api', () => server)
vi.mock('../components/game-view', () => ({ GameView: () => null }))

const page = await import('../app/game/[id]/page')
const params = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  nav.notFound.mockClear()
  server.initialGame.mockReset()
  server.initialPractice.mockReset()
})

describe('/game/[id] (unknown ids)', () => {
  it('answers 404 for a game the API does not know', async () => {
    server.initialGame.mockResolvedValue({ game: undefined, missing: true, now: 1 })
    await expect(page.default(params('nba-000'))).rejects.toThrow('NEXT_NOT_FOUND')
    expect(server.initialGame).toHaveBeenCalledWith('nba-000')
    expect(nav.notFound).toHaveBeenCalledOnce()
  })

  it('renders, without a 404, when the read failed or was late', async () => {
    server.initialGame.mockResolvedValue({ game: undefined, missing: false, now: 1 })
    await expect(page.default(params('nba-401909330'))).resolves.toBeTruthy()
    expect(nav.notFound).not.toHaveBeenCalled()
  })
})
