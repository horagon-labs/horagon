import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import { Keypair } from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import { HoragonApi } from '../src/api'
import { tokenAmount, withRateLimitRetry } from '../src/chain'
import { classifyWallets, TEAM_WALLETS } from '../src/classify'
import { DEFAULT_API_URL, DEFAULT_RPC_URL, isMainnetUrl, loadConfig } from '../src/config'
import { readKeypairFile } from '../src/deps'
import { BANNED_WORDS, gameClock, pct, pts, utc } from '../src/format'

describe('config', () => {
  it('defaults to production reads and the public devnet RPC, send off', () => {
    expect(loadConfig({})).toEqual({
      apiUrl: DEFAULT_API_URL,
      rpcUrl: DEFAULT_RPC_URL,
      allowSend: false,
      keypairPath: undefined,
    })
  })

  it('turns send on only for exactly HORAGON_ALLOW_SEND=1', () => {
    expect(loadConfig({ HORAGON_ALLOW_SEND: '1' }).allowSend).toBe(true)
    for (const v of ['true', 'yes', '0', '']) {
      expect(loadConfig({ HORAGON_ALLOW_SEND: v }).allowSend).toBe(false)
    }
  })

  it('refuses a mainnet RPC URL and a URL that is not http(s)', () => {
    expect(isMainnetUrl('https://api.mainnet-beta.solana.com')).toBe(true)
    expect(() => loadConfig({ HORAGON_RPC_URL: 'https://api.mainnet-beta.solana.com' })).toThrow(
      /mainnet/,
    )
    expect(() => loadConfig({ HORAGON_API_URL: 'ftp://example.invalid' })).toThrow(/http/)
    expect(loadConfig({ HORAGON_API_URL: 'http://localhost:3000/api/v1/' }).apiUrl).toBe(
      'http://localhost:3000/api/v1',
    )
  })
})

describe('classifyWallets', () => {
  it('reads the team list from docs/metrics-wallets.json', () => {
    const file = JSON.parse(
      readFileSync(
        join(
          dirname(fileURLToPath(import.meta.url)),
          '..',
          '..',
          '..',
          'docs',
          'metrics-wallets.json',
        ),
        'utf8',
      ),
    ) as { teamWallets: Array<{ pubkey: string }> }
    expect([...TEAM_WALLETS]).toEqual(file.teamWallets.map((w) => w.pubkey))
    expect(TEAM_WALLETS.has(REFERENCE_AGENT_WALLET)).toBe(true)
  })

  it('classes the agent, team, memo and rate bots, and fans in that order', () => {
    const team = [...TEAM_WALLETS].find((w) => w !== REFERENCE_AGENT_WALLET) as string
    const fan = Keypair.generate().publicKey.toBase58()
    const memo = Keypair.generate().publicKey.toBase58()
    const fast = Keypair.generate().publicKey.toBase58()
    const swaps = [
      { wallet: REFERENCE_AGENT_WALLET, blockTime: 1, botMemo: false },
      { wallet: team, blockTime: 2, botMemo: false },
      { wallet: memo, blockTime: 3, botMemo: true },
      { wallet: fan, blockTime: 4, botMemo: false },
      ...Array.from({ length: 20 }, (_, i) => ({
        wallet: fast,
        blockTime: 100 + i,
        botMemo: false,
      })),
    ]
    const c = classifyWallets(swaps)
    expect(c.get(REFERENCE_AGENT_WALLET)).toBe('agent')
    expect(c.get(team)).toBe('other')
    expect(c.get(memo)).toBe('other')
    expect(c.get(fast)).toBe('other')
    expect(c.get(fan)).toBe('fan')
  })
})

describe('readKeypairFile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'horagon-mcp-'))

  it('reads a Solana CLI keypair file', async () => {
    const kp = Keypair.generate()
    const path = join(dir, 'ok.json')
    writeFileSync(path, JSON.stringify(Array.from(kp.secretKey)))
    expect((await readKeypairFile(path)).publicKey.equals(kp.publicKey)).toBe(true)
  })

  it('never puts the file content in its errors', async () => {
    const path = join(dir, 'bad.json')
    writeFileSync(path, '[1,2,3,"secret-marker"]')
    await expect(readKeypairFile(path)).rejects.toThrow(/64 bytes/)
    await readKeypairFile(path).catch((e: Error) =>
      expect(e.message).not.toContain('secret-marker'),
    )
    const notJson = join(dir, 'nojson.json')
    writeFileSync(notJson, 'secret-marker')
    await readKeypairFile(notJson).catch((e: Error) =>
      expect(e.message).not.toContain('secret-marker'),
    )
    await expect(readKeypairFile(join(dir, 'missing.json'))).rejects.toThrow(/Cannot read/)
  })
})

describe('format', () => {
  it('writes chances, points, UTC times and the game clock', () => {
    expect(pct(0.3921)).toBe('39.2%')
    expect(pct(null)).toBe('n/a')
    expect(pts(-0.029)).toBe('-2.9 pts')
    expect(pts(0.01)).toBe('+1.0 pts')
    expect(utc(1795903200)).toBe('2026-11-28T22:00:00Z')
    expect(utc(null)).toBeNull()
    expect(gameClock(0, null)).toBe('pre-game')
    expect(gameClock(3, 260)).toBe('Q3 4:20')
    expect(gameClock(5, 65)).toBe('OT1 1:05')
    expect(gameClock(4, null)).toBe('Q4 (no clock)')
  })

  it('knows the banned words', () => {
    for (const w of [
      'bet',
      'odds',
      'wager',
      'gamble',
      'luck',
      'lucky',
      `done${String.fromCharCode(33)}`,
    ]) {
      expect(w).toMatch(BANNED_WORDS)
    }
    for (const w of ['better', 'call', 'price', 'chance', 'play money']) {
      expect(w).not.toMatch(BANNED_WORDS)
    }
  })
})

describe('chain helpers', () => {
  it('reads an SPL token amount', () => {
    const data = Buffer.alloc(165)
    data.writeBigUInt64LE(7_400_000n, 64)
    expect(tokenAmount(data)).toBe(7_400_000n)
    expect(tokenAmount(null)).toBeNull()
    expect(tokenAmount(Buffer.alloc(10))).toBeNull()
  })

  it('asks again after a rate limit, and throws anything else at once', async () => {
    let n = 0
    const value = await withRateLimitRetry(async () => {
      if (n++ < 2) throw new Error('429 Too Many Requests')
      return 'ok'
    }, [0, 0, 0])
    expect(value).toBe('ok')
    let m = 0
    await expect(
      withRateLimitRetry(async () => {
        m++
        throw new Error('boom')
      }, [0, 0]),
    ).rejects.toThrow('boom')
    expect(m).toBe(1)
    await expect(
      withRateLimitRetry(async () => {
        throw new Error('429')
      }, [0]),
    ).rejects.toThrow('429')
  })
})

describe('HoragonApi', () => {
  const answer =
    (status: number, body: unknown): typeof fetch =>
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })

  it('turns a problem answer into a HoragonError with its code', async () => {
    const api = new HoragonApi(
      'https://api.invalid/api/v1',
      answer(404, {
        type: 'about:blank',
        title: 'Not Found',
        status: 404,
        detail: 'no such game',
        code: 'NOT_FOUND',
      }),
    )
    await expect(api.game('nba-1')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('refuses a body of the wrong shape', async () => {
    const api = new HoragonApi('https://api.invalid/api/v1', answer(200, { games: [{}] }))
    await expect(api.games()).rejects.toThrow(/unexpected response shape/)
  })

  it('retries a 5xx, then gives up', async () => {
    let n = 0
    const api = new HoragonApi('https://api.invalid/api/v1', async () => {
      n++
      return new Response('{}', { status: 503 })
    })
    await expect(api.night('2026-11-28')).rejects.toThrow(/503/)
    expect(n).toBe(3)
  })
})

describe('docs', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
  const readme = readFileSync(join(root, 'packages', 'mcp', 'README.md'), 'utf8')
  const skill = readFileSync(join(root, 'skills', 'horagon', 'SKILL.md'), 'utf8')

  it('keep the wording rules', () => {
    for (const text of [readme, skill]) {
      expect(text).not.toMatch(BANNED_WORDS)
      expect(text).toMatch(/play\s+money\s+on\s+Solana\s+devnet/i)
      expect(text).toContain(REFERENCE_AGENT_WALLET)
    }
  })

  it('give the skill its frontmatter', () => {
    const front = /^---\nname: horagon\ndescription: (.+)\n---\n/.exec(skill.replace(/\r\n/g, '\n'))
    expect(front?.[1]).toMatch(/Horagon/)
  })
})
