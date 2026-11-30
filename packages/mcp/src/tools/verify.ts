// An independent check of a resolution: the GameMarket and pm-AMM accounts are read on chain
// through the RPC and decoded here, the evidence body is downloaded from the URI written on chain
// and hashed here, and the outcome is worked out again from the final score. The API is used only
// to find the game's accounts and signatures, and every one of those is checked on chain too.
import {
  canonicalize,
  decodeConfig,
  decodeGameMarket,
  decodeMarketAccount,
  deriveConfig,
  deriveGameMarket,
  HORAGON_PROGRAM_ID,
  type HoragonInstructionName,
  horagonInstructionName,
  outcomeFor,
  parseResolutionEvidence,
} from '@horagon/sdk'
import { PublicKey } from '@solana/web3.js'
import type { Deps } from '../deps'
import { PLAY_MONEY, utc } from '../format'
import { matchup, toolResult, winnerMarket } from './common'

export const VERIFY_DESCRIPTION =
  'Independently verify how a Horagon market resolved (play money on Solana devnet). Reads the GameMarket and pm-AMM market accounts on chain through the RPC and decodes them itself, downloads the evidence body from the URI written on chain, computes its SHA-256, compares it with the evidence hash stored on chain, checks that the final score in the evidence implies the outcome on chain, and checks that the propose and finalize transactions on chain hold those exact instructions. Reports each check as pass or fail with the values, and a verdict: verified (final on chain), verified-not-final (proposed or challenged), not-resolved (no result on chain yet; not a failure) or failed. Read-only.'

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

/** A result is written on chain from `proposed` on; it is final from `finalized` on. */
const HAS_RESULT = ['proposed', 'challenged', 'finalized', 'recycled']
const NOT_FINAL = ['proposed', 'challenged']

/** The evidence download waits no longer than the API reads do. */
const EVIDENCE_TIMEOUT_MS = 20_000

/** "e49abe9c...44cc": the form the skill quotes. */
export function shortHash(hex: string | null | undefined): string {
  return hex ? `${hex.slice(0, 8)}...${hex.slice(-4)}` : 'none'
}

export type Verdict = 'verified' | 'verified-not-final' | 'failed' | 'not-resolved'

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
  // No result on chain yet (open, halted): nothing to verify, and nothing failed. The chain
  // decides this, not the API.
  if (!HAS_RESULT.includes(gm.status) || gm.proposedOutcome === null) {
    const failed = checks.some((c) => c.status === 'fail')
    const head = failed
      ? `${game.id} ${matchup(game)}, market ${m.pubkey}: FAILED, and no result on chain yet (on chain: ${gm.status}).`
      : `${game.id} ${matchup(game)}, market ${m.pubkey}: no result on chain yet (on chain: ${gm.status}). Nothing to verify until a result is proposed.`
    return toolResult(
      [
        head,
        ...checks.map((c) => `- ${c.status.toUpperCase()} ${c.name}: ${c.detail}`),
        PLAY_MONEY,
      ].join('\n'),
      {
        gameId: game.id,
        market: m.pubkey,
        verdict: (failed ? 'failed' : 'not-resolved') satisfies Verdict,
        final: false,
        outcome: null,
        onChainStatus: gm.status,
        apiStatus: res.status,
        checks,
        notice: PLAY_MONEY,
      },
    )
  }
  const onChainHash = Buffer.from(gm.evidenceHash).toString('hex')
  add({
    name: 'result-on-chain',
    status: 'pass',
    detail: `a result is written on chain (on chain: ${gm.status}, outcome ${gm.proposedOutcome.toUpperCase()})`,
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
    const r = await deps.fetch(gm.evidenceUri, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(EVIDENCE_TIMEOUT_MS),
    })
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
      detail: `SHA-256 of the downloaded evidence bytes equals the evidence hash stored on chain (computed ${shortHash(bodyHash)}, on chain ${shortHash(onChainHash)})`,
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
          detail: `SHA-256 of the RFC 8785 canonical form of the evidence equals the hash on chain (computed ${shortHash(jcsHash)})`,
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

  // 5. The propose and finalize transactions, on chain: each must hold that exact Horagon
  // instruction (decoded by its discriminator) on this GameMarket.
  const txChecks: ReadonlyArray<readonly [string, string | null, HoragonInstructionName]> = [
    ['propose-transaction', res.proposeSig, 'proposeResult'],
    ['finalize-transaction', res.finalizeSig, 'finalize'],
  ]
  for (const [name, sig, want] of txChecks) {
    if (!sig) {
      add({
        name,
        status: 'skip',
        detail:
          want === 'finalize' && NOT_FINAL.includes(gm.status)
            ? `not finalized yet (on chain: ${gm.status})`
            : 'the API lists no signature for it yet',
      })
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
    const horagonIxs = tx.transaction.message.compiledInstructions
      .filter((ix) => keys.get(ix.programIdIndex)?.equals(HORAGON_PROGRAM_ID))
      .map((ix) => ({
        name: horagonInstructionName(ix.data) ?? null,
        onThisMarket: ix.accountKeyIndexes.some((i) => keys.get(i)?.equals(gmKey) === true),
      }))
    const found = horagonIxs.map((ix) => ix.name ?? 'unknown').join(', ')
    add({
      name,
      status:
        tx.meta?.err === null && horagonIxs.some((ix) => ix.name === want && ix.onThisMarket)
          ? 'pass'
          : 'fail',
      detail: `succeeded on chain and holds the Horagon ${want} instruction on this GameMarket (found: ${found || 'no Horagon instruction'})`,
      values: {
        signature: sig,
        slot: tx.slot,
        blockTime: utc(tx.blockTime ?? null),
        signer: keys.staticAccountKeys[0]?.toBase58(),
        error: tx.meta?.err ?? null,
        expected: want,
        horagonInstructions: horagonIxs,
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
  const challengeEndsAt = gm.status === 'proposed' ? await challengeEnd(deps, gm.proposedAt) : null
  return finish(game, m.pubkey, checks, gm, res, challengeEndsAt)
}

/** proposedAt + the dispute window, read from the Config account on chain (null if unread). */
async function challengeEnd(deps: Deps, proposedAt: number): Promise<number | null> {
  try {
    const info = await deps.rpc.getAccountInfo(deriveConfig(), 'confirmed')
    return info ? proposedAt + decodeConfig(info).disputeWindowSecs : null
  } catch {
    return null
  }
}

function finish(
  game: { id: string; home: string; away: string },
  market: string,
  checks: Check[],
  gm: ReturnType<typeof decodeGameMarket> | null,
  res: { proposeSig: string | null; finalizeSig: string | null; recycleSig: string | null },
  challengeEndsAt: number | null = null,
) {
  const failed = checks.filter((c) => c.status === 'fail')
  const notFinal = gm !== null && NOT_FINAL.includes(gm.status)
  const verdict: Verdict =
    failed.length > 0 ? 'failed' : notFinal ? 'verified-not-final' : 'verified'
  const pending =
    gm?.status === 'challenged'
      ? 'a guardian challenged it, and it is not final until it is finalized'
      : challengeEndsAt !== null
        ? `a guardian can still challenge it until ${utc(challengeEndsAt)}`
        : 'a guardian can still challenge it until the window ends'
  const headline =
    verdict === 'failed'
      ? 'FAILED'
      : verdict === 'verified-not-final'
        ? `VERIFIED so far, not final (on chain: ${gm?.status}; ${pending})`
        : 'VERIFIED'
  const lines = [
    `${game.id} ${matchup(game)}, market ${market}: ${headline} (${checks.filter((c) => c.status === 'pass').length} pass, ${failed.length} fail, ${checks.filter((c) => c.status === 'skip').length} skip).`,
    ...checks.map((c) => `- ${c.status.toUpperCase()} ${c.name}: ${c.detail}`),
    `Signatures: propose ${res.proposeSig ?? 'none'}; finalize ${res.finalizeSig ?? 'none'}${res.recycleSig ? `; recycle ${res.recycleSig}` : ''}.`,
    PLAY_MONEY,
  ]
  return toolResult(lines.join('\n'), {
    gameId: game.id,
    market,
    verdict,
    final: verdict === 'verified',
    outcome: gm?.proposedOutcome ?? null,
    onChainStatus: gm?.status ?? null,
    challengeEndsAt: utc(challengeEndsAt),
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
