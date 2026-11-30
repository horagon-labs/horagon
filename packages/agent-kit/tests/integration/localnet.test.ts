// Optional, against a local validator (Surfpool or solana-test-validator) only. Skipped unless
// HORAGON_IT_RPC is set, e.g.
//   HORAGON_IT_RPC=http://127.0.0.1:8899 pnpm --filter @horagon/agent-kit test
// It checks the kit's cluster guard on that RPC, then sends, from a freshly generated throwaway
// key funded by the local airdrop, the two memos an agent swap carries, and reads them back the
// way the indexer does. Never a devnet RPC, never a project key.
import {
  agentMemoIx,
  BOT_MEMO,
  botMemoIx,
  isBotMemoInstruction,
  parseAgentMemo,
} from '@horagon/sdk'
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js'
import { describe, expect, it } from 'vitest'
import { checkCluster, checkRpcUrl } from '../../src/guards'

const RPC = process.env.HORAGON_IT_RPC

describe.skipIf(!RPC)('on a local validator (HORAGON_IT_RPC)', () => {
  it('passes --cluster localnet, and the chain takes both memos from a fresh key', async () => {
    const url = RPC as string
    checkRpcUrl(url, 'localnet')
    const connection = new Connection(url, 'confirmed')
    await checkCluster(connection, 'localnet')
    // A local validator is never devnet: the devnet check refuses it.
    await expect(checkCluster(connection, 'devnet')).rejects.toThrow()

    const agent = Keypair.generate()
    const drop = await connection.requestAirdrop(agent.publicKey, LAMPORTS_PER_SOL)
    const latest = await connection.getLatestBlockhash('confirmed')
    await connection.confirmTransaction({ signature: drop, ...latest }, 'confirmed')

    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed')
    const tx = new VersionedTransaction(
      new TransactionMessage({
        payerKey: agent.publicKey,
        recentBlockhash: blockhash,
        instructions: [botMemoIx(), agentMemoIx('it-agent')],
      }).compileToV0Message(),
    )
    tx.sign([agent])
    const sig = await connection.sendRawTransaction(tx.serialize())
    const res = await connection.confirmTransaction(
      { signature: sig, blockhash, lastValidBlockHeight },
      'confirmed',
    )
    expect(res.value.err).toBeNull()

    const got = await connection.getTransaction(sig, {
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 0,
    })
    const msg = got?.transaction.message
    if (!msg) throw new Error('transaction not found')
    const keys = msg.staticAccountKeys
    const ixs = msg.compiledInstructions
    const program = (i: number) => keys[ixs[i]?.programIdIndex ?? -1]
    expect(
      isBotMemoInstruction(
        program(0) as (typeof keys)[number],
        ixs[0]?.accountKeyIndexes.length ?? -1,
        ixs[0]?.data ?? new Uint8Array(),
      ),
    ).toBe(true)
    expect(
      parseAgentMemo(
        program(1) as (typeof keys)[number],
        ixs[1]?.accountKeyIndexes.length ?? -1,
        ixs[1]?.data ?? new Uint8Array(),
      ),
    ).toBe('it-agent')
    expect(BOT_MEMO).toBe('horagon:bot')
  })
})
