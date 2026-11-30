import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLAY_MONEY_NOTICE } from '@horagon/sdk'
import { Keypair } from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import { type CliDeps, runCli, strategyLoadError, tsStrategy } from '../src/commands'
import { keygen, keyPath } from '../src/keys'
import { LedgerError, ledgerPath, lockAgent, lockPath } from '../src/ledger'
import { MockApi, MockConnection, NOW } from './helpers'

const PKG = fileURLToPath(new URL('..', import.meta.url))
const EXAMPLE = join(PKG, 'examples', 'follow-model.ts')

/** A strategy file with TypeScript-only syntax, so only tsx can load it. */
function tsFile(dir: string, body = 'return null'): string {
  const file = join(dir, 'tmp-strategy.ts')
  writeFileSync(
    file,
    `interface In { model: { home: number | null } }
const name: string = 'tmp-agent'
export default {
  name,
  decide(input: In): { side: 'home'; usdc: number; reason: string } | null {
    void input
    ${body}
  },
}
`,
  )
  return file
}

function deps(over: Partial<CliDeps> & { home: string }) {
  const lines: string[] = []
  const connection = new MockConnection()
  const api = new MockApi()
  let rounds = 0
  const d: CliDeps = {
    connection: () => connection as unknown as ReturnType<CliDeps['connection']>,
    api: () => api as unknown as ReturnType<CliDeps['api']>,
    loadStrategy: tsStrategy,
    log: (l) => lines.push(l),
    now: () => NOW,
    env: { HORAGON_AGENT_HOME: over.home },
    // One round, then stop.
    wait: async () => ++rounds < 1,
    ...over,
  }
  return { d, lines, connection, api }
}

const offline = () => {
  throw new Error('no network in this test')
}

describe('keygen (a spawned CLI, a temp HOME)', () => {
  it('writes a 0600 key under ~/.horagon-agent/keys, prints only the public key, never overwrites', () => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home }
    delete env.HORAGON_AGENT_HOME
    const cli = (...args: string[]) =>
      spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], {
        cwd: PKG,
        env,
        encoding: 'utf8',
      })
    const first = cli('keygen', '--name', 't1')
    expect(first.status).toBe(0)
    const path = join(home, '.horagon-agent', 'keys', 't1.json')
    const secret = JSON.parse(readFileSync(path, 'utf8')) as number[]
    const pubkey = Keypair.fromSecretKey(Uint8Array.from(secret)).publicKey.toBase58()
    expect(first.stdout.trim()).toBe(pubkey)
    // POSIX modes only: Windows has no 0600.
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)
    const again = cli('keygen', '--name', 't1')
    expect(again.status).toBe(1)
    expect(again.stdout).toMatch(/already exists/)
    // The key is unchanged.
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(secret)
  }, 180_000)

  it('refuses a reserved name', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const { d, lines } = deps({ home })
    expect(await runCli(['keygen', '--name', 'horagon-bot'], d)).toBe(1)
    expect(lines.join('\n')).toMatch(/Not a usable agent name/)
  })
})

describe('usage', () => {
  it('a bare --help exits 0, no command exits 2', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const { d, lines } = deps({ home, connection: offline, api: offline })
    expect(await runCli(['--help'], d)).toBe(0)
    expect(lines.join('\n')).toMatch(/Dry run is the default/)
    expect(await runCli([], d)).toBe(2)
  })

  it.each([
    "Cannot find module '@horagon/agent-kit'\nRequire stack:\n- /tmp/outside.ts",
    "Cannot find package '@horagon/agent-kit' imported from /tmp/outside.ts",
  ])('a strategy outside the workspace gets a hint, not a bare stack (%#)', async (message) => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const { d, lines } = deps({
      home,
      connection: offline,
      api: offline,
      loadStrategy: async (file) => {
        throw strategyLoadError(file, new Error(message))
      },
    })
    expect(await runCli(['replay', '--strategy', '/tmp/outside.ts'], d)).toBe(1)
    const text = lines.join('\n')
    expect(text).toMatch(/Put your strategy in packages\/agent-kit\/examples\//)
    expect(text).not.toMatch(/Require stack/)
  })

  it('passes any other load error through unchanged', () => {
    const err = new Error("Cannot find module './helpers'")
    expect(strategyLoadError('x.ts', err)).toBe(err)
  })
})

describe('replay', () => {
  it('runs the example offline, with the notice first', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const { d, lines } = deps({ home, connection: offline, api: offline })
    expect(await runCli(['replay', '--strategy', EXAMPLE], d)).toBe(0)
    expect(lines[0]).toBe(PLAY_MONEY_NOTICE)
    expect(lines.join('\n')).toMatch(/3 games, \d+ calls, \d+ mUSDC\./)
  })
})

describe('run', () => {
  it('loads a TypeScript strategy through tsx and dry-runs a round, sending nothing', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const file = tsFile(home, "return { side: 'home', usdc: 10, reason: 'ts file' }")
    const { d, lines, connection } = deps({ home })
    expect(await runCli(['run', '--strategy', file], d)).toBe(0)
    expect(lines[0]).toBe(PLAY_MONEY_NOTICE)
    const text = lines.join('\n')
    expect(text).toMatch(/Dry run \(nothing is sent\): tmp-agent/)
    expect(text).toMatch(/call home 10 mUSDC.*ts file.*dry run/)
    expect(connection.sent).toHaveLength(0)
  })

  it.each([
    [['--live', '--dry-run'], /cannot both/],
    [['--live', '--practice'], /no one else trades its replay/],
    [['--max-per-game', '2001'], /from 1 to 2000/],
    [['--max-per-swap', '101'], /from 1 to 100/],
    [['--max-swaps', '61'], /from 1 to 60/],
    [['--rpc', 'https://api.mainnet-beta.solana.com'], /mainnet/],
    [['--cluster', 'localnet', '--rpc', 'https://api.devnet.solana.com'], /not local/],
    [['--name', 'horagon'], /Not a usable agent name/],
  ])('refuses %j', async (args, message) => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const file = tsFile(home)
    const { d, lines, connection } = deps({ home })
    expect(await runCli(['run', '--strategy', file, ...args], d)).toBe(1)
    expect(lines.join('\n')).toMatch(message)
    expect(connection.sent).toHaveLength(0)
  })

  it('refuses an RPC that reports another genesis', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const { d, lines, connection } = deps({ home })
    connection.genesis = Keypair.generate().publicKey.toBase58()
    expect(await runCli(['run', '--strategy', tsFile(home)], d)).toBe(1)
    expect(lines.join('\n')).toMatch(/does not serve Solana devnet/)
  })

  it('refuses live mode without a key, and with an unreadable ledger', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const file = tsFile(home)
    const a = deps({ home })
    expect(await runCli(['run', '--strategy', file, '--live'], a.d)).toBe(1)
    expect(a.lines.join('\n')).toMatch(/--live needs a key/)

    keygen('tmp-agent', home)
    writeFileSync(ledgerPath('tmp-agent', home), 'not json\n')
    const b = deps({ home })
    expect(await runCli(['run', '--strategy', file, '--live'], b.d)).toBe(1)
    expect(b.lines.join('\n')).toMatch(/Ledger line 1 is not JSON/)
    expect(b.connection.sent).toHaveLength(0)
  }, 180_000)

  it('runs one live process per name: a held lock refuses, a stale one is taken over', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const file = tsFile(home)
    keygen('tmp-agent', home)
    const lock = lockPath('tmp-agent', home)

    // Held by a live process (this one): refused before any read or send.
    writeFileSync(lock, `${process.pid}\n`)
    const a = deps({ home })
    expect(await runCli(['run', '--strategy', file, '--live'], a.d)).toBe(1)
    expect(a.lines.join('\n')).toMatch(/one live process per agent name/)
    expect(await runCli(['claim', '--name', 'tmp-agent', '--live'], a.d)).toBe(1)
    expect(existsSync(lock)).toBe(true)

    // Held by a process that is gone: taken over, and released when the run ends.
    writeFileSync(lock, '2147483646\n')
    const b = deps({ home })
    expect(await runCli(['run', '--strategy', file, '--live'], b.d)).toBe(0)
    expect(b.lines.join('\n')).toMatch(/LIVE: tmp-agent/)
    expect(existsSync(lock)).toBe(false)

    // A dry run takes no lock.
    writeFileSync(lock, `${process.pid}\n`)
    const c = deps({ home })
    expect(await runCli(['run', '--strategy', file], c.d)).toBe(0)
  }, 180_000)

  it('a second lock on one name is refused while the first is held', () => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const path = lockPath('t2', home)
    const release = lockAgent(path)
    expect(readFileSync(path, 'utf8').trim()).toBe(String(process.pid))
    expect(() => lockAgent(path, process.pid + 1)).toThrow(LedgerError)
    release()
    expect(existsSync(path)).toBe(false)
    lockAgent(path)()
  })

  it('status shows the wallet, SOL and mUSDC', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    const { pubkey } = keygen('tmp-agent', home)
    expect(readFileSync(keyPath('tmp-agent', home), 'utf8')).not.toContain(pubkey)
    const { d, lines } = deps({ home })
    expect(await runCli(['status', '--name', 'tmp-agent'], d)).toBe(0)
    expect(lines.join(' ')).toContain(pubkey)
    expect(lines.join(' ')).toMatch(/SOL 2, mUSDC 1000/)
  })
})

describe('fund', () => {
  it('asks for a devnet airdrop under 0.05 SOL, then the faucet', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    keygen('t1', home)
    const { d, lines, connection, api } = deps({ home })
    const asked: number[] = []
    Object.assign(connection, {
      getBalance: async () => 0,
      requestAirdrop: async (_k: unknown, lamports: number) => {
        asked.push(lamports)
        return 'airdrop-sig'
      },
    })
    Object.assign(api, { faucet: async () => ({ signature: null, amountUsdc: '1000' }) })
    expect(await runCli(['fund', '--name', 't1'], d)).toBe(0)
    expect(asked).toEqual([1_000_000_000])
    expect(lines.join('\n')).toMatch(/Faucet: 1000 mUSDC/)
  })

  it('explains how to fund by hand on a 429', async () => {
    const home = mkdtempSync(join(tmpdir(), 'kit-home-'))
    keygen('t1', home)
    const { d, lines, connection } = deps({ home })
    Object.assign(connection, {
      getBalance: async () => 0,
      requestAirdrop: async () => {
        throw new Error('429 Too Many Requests')
      },
    })
    expect(await runCli(['fund', '--name', 't1'], d)).toBe(1)
    expect(lines.join('\n')).toMatch(/faucet\.solana\.com/)
  })
})
