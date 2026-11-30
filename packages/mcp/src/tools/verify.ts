// An independent check of a resolution: the GameMarket and pm-AMM accounts are read on chain
// through the RPC and decoded here, the evidence body is downloaded from the URI written on chain
// and hashed here, and the outcome is worked out again from the final score. The API is used only
// to find the game's accounts and signatures, and every one of those is checked on chain too.
import {
  canonicalize,
  decodeGameMarket,
  decodeMarketAccount,
  deriveGameMarket,
  HORAGON_PROGRAM_ID,
  outcomeFor,
  parseResolutionEvidence,
} from '@horagon/sdk'
import { PublicKey } from '@solana/web3.js'
import type { Deps } from '../deps'
import { PLAY_MONEY, utc } from '../format'
import { matchup, toolResult, winnerMarket } from './common'

export const VERIFY_DESCRIPTION =
  'Independently verify how a Horagon market resolved (play money on Solana devnet). Reads the GameMarket and pm-AMM market accounts on chain through the RPC and decodes them itself, downloads the evidence body from the URI written on chain, computes its SHA-256, compares it with the evidence hash stored on chain, checks that the final score in the evidence implies the outcome on chain, and checks the propose and finalize transactions on chain. Reports each check as pass or fail with the values. Read-only.'

export type CheckStatus = 'pass' | 'fail' | 'skip'
export interface Check {
  name: string
  status: CheckStatus
  detail: string
  values?: Record<string, unknown>
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return Buffer.from(digest).toString('hex')
}

const OUTCOME_SIDE = { 1: 'yes', 2: 'no' } as const

export async function verifyResolution(deps: Deps, input: { gameId: string }) {
  const checks: Check[] = []
  const add = (c: Check) => checks.push(c)
  const game = await deps.api.game(input.gameId)
  const m = winnerMarket(game)
  const res = game.resolutions.find((r) => r.market === m.pubkey)
  if (!res) {
    return toolResult(
      `${game.id} ${matchup(game)}: no resolution yet (market ${m.status}). Nothing to verify.`,
      { gameId: game.id, verdict: 'not-resolved', checks, notice: PLAY_MONEY },
    )
  }

  // 1. The GameMarket account, read and decoded here.
  const gmKey = new PublicKey(res.gameMarket)
  const gmInfo = await deps.rpc.getAccountInfo(gmKey, 'confirmed')
  if (!gmInfo) {
    add({ name: 'game-market-account', status: 'fail', detail: `no account at ${res.gameMarket}` })
    return finish(game, m.pubkey, checks, null, res)
  }
  const gm = decodeGameMarket(gmInfo)
  const pda = deriveGameMarket(gm.marketId)
  add({
    name: 'game-market-account',
    status: gmInfo.owner.equals(HORAGON_PROGRAM_ID) && pda.equals(gmKey) ? 'pass' : 'fail',
    detail: 'owned by the Horagon program, and its address is the PDA of its own market id',
    values: {
      address: gmKey.toBase58(),
      owner: gmInfo.owner.toBase58(),
      horagonProgram: HORAGON_PROGRAM_ID.toBase58(),
      marketId: gm.marketId.toString(),
      derivedPda: pda.toBase58(),
    },
  })
  const [league, externalId] = game.id.split('-')
  const identityOk =
    gm.market.toBase58() === m.pubkey &&
    gm.externalGameId === externalId &&
    gm.league.toLowerCase() === league &&
    gm.home === game.home &&
    gm.away === game.away &&
    gm.kind === 0
  add({
    name: 'game-identity',
    status: identityOk ? 'pass' : 'fail',
    detail: 'the on-chain record names this game, these teams and this market',
    values: {
      market: gm.market.toBase58(),
      league: gm.league,
      externalGameId: gm.externalGameId,
      home: gm.home,
      away: gm.away,
      kind: gm.kind === 0 ? 'winner' : 'second-half',
      scheduledTipoff: utc(gm.scheduledTipoff),
    },
  })
  const settled = ['proposed', 'challenged', 'finalized', 'recycled'].includes(gm.status)
  const onChainHash = Buffer.from(gm.evidenceHash).toString('hex')
  add({
    name: 'result-on-chain',
    status: settled && gm.proposedOutcome !== null ? 'pass' : 'fail',
    detail: 'a result is written on chain',
    values: {
      status: gm.status,
      proposedOutcome: gm.proposedOutcome,
      evidenceHash: onChainHash,
      evidenceUri: gm.evidenceUri,
      proposedAt: utc(gm.proposedAt),
      proposer: gm.proposer.toBase58(),
      challengeCount: gm.challengeCount,
      finalizedAt: gm.finalizedAt > 0 ? utc(gm.finalizedAt) : null,
    },
  })

  // 2. The evidence body, from the URI on chain, hashed here.
  let body: Uint8Array | null = null
  try {
    const r = await deps.fetch(gm.evidenceUri, { headers: { accept: 'application/json' } })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    body = new Uint8Array(await r.arrayBuffer())
  } catch (err) {
    add({
      name: 'evidence-download',
      status: 'fail',
      detail: `cannot download ${gm.evidenceUri}: ${err instanceof Error ? err.message : String(err)}`,
    })
  }
  let evidence: ReturnType<typeof parseResolutionEvidence> | null = null
  if (body) {
    const bodyHash = await sha256Hex(body)
    add({
      name: 'evidence-hash',
      status: bodyHash === onChainHash ? 'pass' : 'fail',
      detail: 'SHA-256 of the downloaded evidence bytes equals the evidence hash stored on chain',
      values: { computed: bodyHash, onChain: onChainHash, bytes: body.length, uri: gm.evidenceUri },
    })
    let parsed: unknown = null
    try {
      parsed = JSON.parse(new TextDecoder().decode(body))
    } catch {
      add({ name: 'evidence-json', status: 'fail', detail: 'the evidence body is not JSON' })
    }
    if (parsed !== null) {
      let canonical: string | null = null
      try {
        canonical = canonicalize(parsed)
      } catch (err) {
        add({
          name: 'evidence-canonical',
          status: 'fail',
          detail: err instanceof Error ? err.message : String(err),
        })
      }
      if (canonical !== null) {
        const jcsHash = await sha256Hex(new TextEncoder().encode(canonical))
        add({
          name: 'evidence-canonical',
          status: jcsHash === onChainHash ? 'pass' : 'fail',
          detail: 'SHA-256 of the RFC 8785 canonical form of the evidence equals the hash on chain',
          values: { computed: jcsHash, onChain: onChainHash },
        })
      }
      try {
        evidence = parseResolutionEvidence(parsed)
        add({
          name: 'evidence-rules',
          status: 'pass',
          detail:
            'the evidence is well formed: the periods add up to the final score, the rule fits the market kind',
          values: {
            status: evidence.status,
            rule: evidence.rule,
            homeScore: evidence.homeScore,
            awayScore: evidence.awayScore,
            periods: evidence.periods,
            sources: evidence.sources,
          },
        })
      } catch (err) {
        add({
          name: 'evidence-rules',
          status: 'fail',
          detail: err instanceof Error ? err.message : String(err),
        })
      }
    }
  }

  // 3. The outcome, worked out again from the score, against the chain.
  if (evidence) {
    add({
      name: 'evidence-identity',
      status:
        evidence.gameId === gm.externalGameId &&
        evidence.home === gm.home &&
        evidence.away === gm.away &&
        evidence.kind === gm.kind &&
        evidence.league === gm.league
          ? 'pass'
          : 'fail',
      detail: 'the evidence names the same game, teams and market kind as the chain',
      values: {
        gameId: evidence.gameId,
        home: evidence.home,
        away: evidence.away,
        kind: evidence.kind,
      },
    })
    const implied =
      evidence.status === 'postponed'
        ? 'no'
        : outcomeFor(evidence.kind, evidence.homeScore, evidence.awayScore, evidence.periods)
    add({
      name: 'outcome-from-score',
      status: implied === gm.proposedOutcome && implied === evidence.outcome ? 'pass' : 'fail',
      detail: `the final score ${evidence.away} ${evidence.awayScore}-${evidence.homeScore} ${evidence.home} implies ${implied.toUpperCase()} (YES = ${evidence.home} wins, overtime included); the chain says ${String(gm.proposedOutcome).toUpperCase()}`,
      values: { implied, onChain: gm.proposedOutcome, inEvidence: evidence.outcome },
    })
  } else {
    add({ name: 'outcome-from-score', status: 'skip', detail: 'no readable evidence' })
  }

  // 4. The pm-AMM market paid out on the same side.
  if (gm.status === 'finalized' || gm.status === 'recycled') {
    const mi = await deps.rpc.getAccountInfo(gm.market, 'confirmed')
    if (!mi) {
      add({ name: 'pm-amm-resolution', status: 'fail', detail: 'pm-AMM market account not found' })
    } else {
      const acct = decodeMarketAccount(mi)
      const side = OUTCOME_SIDE[acct.winningSide as 1 | 2] ?? null
      add({
        name: 'pm-amm-resolution',
        status: acct.resolved && side === gm.proposedOutcome ? 'pass' : 'fail',
        detail: 'the pm-AMM market is resolved on the same side as the Horagon result',
        values: { resolved: acct.resolved, winningSide: side, name: acct.name },
      })
    }
  } else {
    add({
      name: 'pm-amm-resolution',
      status: 'skip',
      detail: `not finalized yet (on chain: ${gm.status}); the pm-AMM market resolves at finalize`,
    })
  }

  // 5. The propose and finalize transactions, on chain.
  for (const [name, sig] of [
    ['propose-transaction', res.proposeSig],
    ['finalize-transaction', res.finalizeSig],
  ] as const) {
    if (!sig) {
      add({ name, status: 'skip', detail: 'no signature yet' })
      continue
    }
    const tx = await deps.rpc.getTransaction(sig, {
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 0,
    })
    if (!tx) {
      add({
        name,
        status: 'fail',
        detail: `transaction ${sig} not found on chain`,
        values: { signature: sig },
      })
      continue
    }
    const keys = tx.transaction.message.getAccountKeys(
      tx.meta?.loadedAddresses ? { accountKeysFromLookups: tx.meta.loadedAddresses } : undefined,
    )
    const touches = keys.staticAccountKeys.some((k) => k.equals(gmKey))
    const callsHoragon = tx.transaction.message.compiledInstructions.some((ix) =>
      keys.get(ix.programIdIndex)?.equals(HORAGON_PROGRAM_ID),
    )
    add({
      name,
      status: tx.meta?.err === null && touches && callsHoragon ? 'pass' : 'fail',
      detail: 'succeeded on chain, called the Horagon program and wrote this GameMarket',
      values: {
        signature: sig,
        slot: tx.slot,
        blockTime: utc(tx.blockTime ?? null),
        signer: keys.staticAccountKeys[0]?.toBase58(),
        error: tx.meta?.err ?? null,
      },
    })
  }

  // 6. The API agrees with the chain (informative: the checks above never trust it).
  add({
    name: 'api-agrees',
    status:
      res.evidenceHash === onChainHash && res.outcome === gm.proposedOutcome ? 'pass' : 'fail',
    detail: 'the API serves the same evidence hash and outcome as the chain',
    values: { apiHash: res.evidenceHash, apiOutcome: res.outcome, apiStatus: res.status },
  })
  return finish(game, m.pubkey, checks, gm, res)
}

function finish(
  game: { id: string; home: string; away: string },
  market: string,
  checks: Check[],
  gm: ReturnType<typeof decodeGameMarket> | null,
  res: { proposeSig: string | null; finalizeSig: string | null; recycleSig: string | null },
) {
  const failed = checks.filter((c) => c.status === 'fail')
  const verdict = failed.length === 0 ? 'verified' : 'failed'
  const lines = [
    `${game.id} ${matchup(game)}, market ${market}: ${verdict === 'verified' ? 'VERIFIED' : 'FAILED'} (${checks.filter((c) => c.status === 'pass').length} pass, ${failed.length} fail, ${checks.filter((c) => c.status === 'skip').length} skip).`,
    ...checks.map((c) => `- ${c.status.toUpperCase()} ${c.name}: ${c.detail}`),
    `Signatures: propose ${res.proposeSig ?? 'none'}; finalize ${res.finalizeSig ?? 'none'}${res.recycleSig ? `; recycle ${res.recycleSig}` : ''}.`,
    PLAY_MONEY,
  ]
  return toolResult(lines.join('\n'), {
    gameId: game.id,
    market,
    verdict,
    outcome: gm?.proposedOutcome ?? null,
    onChainStatus: gm?.status ?? null,
    checks,
    signatures: {
      propose: res.proposeSig,
      finalize: res.finalizeSig,
      recycle: res.recycleSig,
      explorer: [res.proposeSig, res.finalizeSig]
        .filter((s): s is string => s !== null)
        .map((s) => `https://explorer.solana.com/tx/${s}?cluster=devnet`),
    },
    notice: PLAY_MONEY,
  })
}
