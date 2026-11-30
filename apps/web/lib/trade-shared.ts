// What the screens share with the send code of lib/trade.ts, without web3.js (R5c): the stages of
// a send, the slippage it allows, and the transaction an error names. lib/trade.ts signs, so it
// loads with the first send; the crown and ErrorText read these on every page load, `/` included,
// so nothing here reaches the SDK client or zod (S3).
import { isHoragonError } from '@horagon/sdk/errors'

export type TradeStage = 'building' | 'signing' | 'submitting' | 'confirming' | 'requoting'

export const DEFAULT_SLIPPAGE_BPS = 200

/** How long a send waits for the chain's answer, and how often it asks (GET /tx/{signature}). */
export const CALL_WAIT_MS = 60_000
export const CALL_POLL_MS = 1_000
/**
 * About how long a built transaction can still land: its blockhash's life on Solana (150 blocks
 * at about 400 ms each, plus the time the API's blockhash was already old). After it, an unknown
 * signature can no longer land.
 */
export const BLOCKHASH_LAND_SECS = 90

/**
 * The chain gave no final answer for this signature in time (or still says pending): the send may
 * still land. Set by lib/trade.ts on the error it throws; read here, without web3.js.
 */
export const UNSURE = Symbol.for('horagon.call.unsure')
/** The send landed and failed: its signature, and whether the play wallet paid the fee. */
export const LANDED = Symbol.for('horagon.call.landed')

export interface Landed {
  signature: string
  /**
   * The built transaction's fee payer was the play wallet itself. When it was the sponsor, a
   * failed transaction took nothing from the wallet: every instruction reverted, and only the
   * fee payer pays the fee.
   */
  walletPaidFee: boolean
}

/** The signature of a send the chain has not answered yet (it may still land), or null. */
export function unsureSignature(err: unknown): string | null {
  if (!isHoragonError(err) || (err as { [UNSURE]?: unknown })[UNSURE] !== true) return null
  return failedSignature(err)
}

/** The landed-and-failed facts of a send's error, or null for any other error. */
export function landedOf(err: unknown): Landed | null {
  if (!isHoragonError(err)) return null
  const l = (err as { [LANDED]?: Landed })[LANDED]
  return l && typeof l.signature === 'string' ? l : null
}

/**
 * The transaction an error names (it may still land), or null: the SDK's `errorSignature` rule, a
 * string `signature` on a HoragonError (test/trade.test.ts holds the two to the same answers).
 */
export function failedSignature(err: unknown): string | null {
  if (!isHoragonError(err)) return null
  const signature = (err as { signature?: unknown }).signature
  return typeof signature === 'string' ? signature : null
}

/**
 * Loads the signer, then sends only if the trade is still allowed as of now (R5c refix). The first
 * send of a page waits for that load, and the game can reach its final meanwhile, before
 * the keeper's halt reaches the index, when the API would still build. Null when `stillOk` refused:
 * nothing was built, signed or sent.
 */
export async function whenStillOk<M, R>(
  load: () => Promise<M>,
  stillOk: () => boolean,
  send: (signer: M) => Promise<R>,
): Promise<R | null> {
  const signer = await load()
  return stillOk() ? send(signer) : null
}
