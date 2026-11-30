// send_call against a mocked connection only: it must never reach a live market from a test (the
// fan count stays honest). The market account is the real one recorded for prepare-open.
import { MAINNET_GENESIS_HASH, MEMO_PROGRAM_ID } from '@horagon/sdk'
import { Keypair, PublicKey, VersionedTransaction } from '@solana/web3.js'
import bs58 from 'bs58'
import { describe, expect, it, vi } from 'vitest'
import type { Rpc } from '../src/chain'
import { sendCall } from '../src/tools/trade'
import { call, connect, loadFixture, replayDeps } from './replay'

const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
const GAME = 'nba-401910059'

function recorded(method: string) {
  const f = loadFixture('prepare-open')
  const e = f.exchanges.find((x) => x.rpc?.[0]?.[0] === method)
  if (!e) throw new Error(`no ${method} in prepare-open`)
  return (JSON.parse(e.body) as { result: unknown }).result
}

function tokenAccount(amount: bigint): Buffer {
  const data = Buffer.alloc(165)
  data.writeBigUInt64LE(amount, 64)
  return data
}

function mockRpc(opts: { simErr?: unknown; genesis?: string } = {}) {
  const market = recorded('getAccountInfo') as {
    value: { data: [string, string]; owner: string; lamports: number }
  }
  const blockhash = recorded('getLatestBlockhash') as {
    value: { blockhash: string; lastValidBlockHeight: number }
  }
  const sendRawTransaction = vi.fn(
    async (_raw: Buffer | Uint8Array | number[]) =>
      'SentSig11111111111111111111111111111111111111111111111111111111111',
  )
  const rpc = {
    getAccountInfo: vi.fn(async () => ({
      data: Buffer.from(market.value.data[0], 'base64'),
      owner: new PublicKey(market.value.owner),
      lamports: market.value.lamports,
      executable: false,
    })),
    getMultipleAccountsInfo: vi.fn(async () => [
      {
        data: tokenAccount(100_000_000n),
        owner: PublicKey.default,
        lamports: 1,
        executable: false,
      },
      null,
      null,
      { data: tokenAccount(1n), owner: PublicKey.default, lamports: 1, executable: false },
      { data: tokenAccount(1n), owner: PublicKey.default, lamports: 1, executable: false },
    ]),
    getLatestBlockhash: vi.fn(async () => blockhash.value),
    simulateTransaction: vi.fn(async () => ({
      context: { slot: 1 },
      value: {
        err: opts.simErr ?? null,
        logs: ['Program log: mocked'],
        unitsConsumed: 600_000,
        accounts: [
          { data: [tokenAccount(95_000_000n).toString('base64'), 'base64'] },
          { data: [tokenAccount(7_400_000n).toString('base64'), 'base64'] },
        ],
      },
    })),
    sendRawTransaction,
    confirmTransaction: vi.fn(async () => ({ context: { slot: 2 }, value: { err: null } })),
    getGenesisHash: vi.fn(async () => opts.genesis ?? DEVNET_GENESIS),
    getSignaturesForAddress: vi.fn(async () => []),
    getTransaction: vi.fn(async () => null),
  }
  return { rpc: rpc as unknown as Rpc, sendRawTransaction }
}

function setup(
  opts: { allowSend?: boolean; rpcUrl?: string; simErr?: unknown; genesis?: string } = {},
) {
  const { deps } = replayDeps(loadFixture('prepare-open'), { allowSend: opts.allowSend ?? true })
  const { rpc, sendRawTransaction } = mockRpc(opts)
  const keypair = Keypair.generate()
  deps.rpc = rpc
  deps.readKeypair = vi.fn(async () => keypair)
  if (opts.rpcUrl) deps.config = { ...deps.config, rpcUrl: opts.rpcUrl }
  return { deps, keypair, sendRawTransaction }
}

const input = {
  gameId: GAME,
  side: 'home' as const,
  amountUsdc: '5',
  keypairPath: '/tmp/test-key.json',
}

describe('send_call', () => {
  it('refuses without HORAGON_ALLOW_SEND, even when called directly', async () => {
    const { deps, sendRawTransaction } = setup({ allowSend: false })
    await expect(sendCall(deps, { ...input, confirm: true })).rejects.toThrow(
      /HORAGON_ALLOW_SEND=1/,
    )
    expect(sendRawTransaction).not.toHaveBeenCalled()
    const { tools } = await (await connect(deps)).listTools()
    expect(tools.map((t) => t.name)).not.toContain('send_call')
  })

  it('refuses without confirm: true', async () => {
    const { deps, sendRawTransaction } = setup()
    const client = await connect(deps)
    for (const confirm of [false, undefined]) {
      const r = await call(client, 'send_call', {
        ...input,
        ...(confirm === undefined ? {} : { confirm }),
      })
      expect(r.isError).toBe(true)
    }
    await expect(sendCall(deps, { ...input, confirm: false })).rejects.toThrow(/confirm: true/)
    expect(sendRawTransaction).not.toHaveBeenCalled()
  })

  it('refuses a mainnet RPC URL', async () => {
    const { deps, sendRawTransaction } = setup({ rpcUrl: 'https://api.mainnet-beta.solana.com' })
    await expect(sendCall(deps, { ...input, confirm: true })).rejects.toThrow(/mainnet/)
    expect(sendRawTransaction).not.toHaveBeenCalled()
  })

  it('refuses an RPC that serves mainnet behind any URL', async () => {
    const { deps, sendRawTransaction } = setup({ genesis: MAINNET_GENESIS_HASH })
    await expect(sendCall(deps, { ...input, confirm: true })).rejects.toThrow(/mainnet/)
    expect(sendRawTransaction).not.toHaveBeenCalled()
  })

  it('does not send when the simulation fails', async () => {
    const { deps, sendRawTransaction } = setup({
      simErr: { InstructionError: [3, { Custom: 6004 }] },
    })
    await expect(sendCall(deps, { ...input, confirm: true })).rejects.toThrow(/simulation failed/)
    expect(sendRawTransaction).not.toHaveBeenCalled()
  })

  it('signs with the keypair file, sends once with the bot memo, and never returns the key', async () => {
    const { deps, keypair, sendRawTransaction } = setup()
    const r = await call(await connect(deps), 'send_call', { ...input, confirm: true })
    expect(r.isError).toBe(false)
    expect(sendRawTransaction).toHaveBeenCalledTimes(1)
    const raw = sendRawTransaction.mock.calls[0]?.[0] as Uint8Array
    const tx = VersionedTransaction.deserialize(raw)
    const keys = tx.message.staticAccountKeys
    expect(keys[0]?.equals(keypair.publicKey)).toBe(true)
    expect(tx.signatures[0]?.some((b) => b !== 0)).toBe(true)
    expect(
      tx.message.compiledInstructions.some((ix) =>
        keys[ix.programIdIndex]?.equals(MEMO_PROGRAM_ID),
      ),
    ).toBe(true)
    expect(r.json).toMatchObject({ sent: true, confirmed: true, botMemo: true })
    const everything = r.summary + JSON.stringify(r.json)
    const secret = keypair.secretKey
    expect(everything).not.toContain(bs58.encode(secret))
    expect(everything).not.toContain(Buffer.from(secret).toString('hex'))
    expect(everything).not.toContain(Buffer.from(secret).toString('base64'))
    expect(everything).not.toContain(JSON.stringify(Array.from(secret)))
    expect(deps.readKeypair).toHaveBeenCalledWith('/tmp/test-key.json')
  })
})
