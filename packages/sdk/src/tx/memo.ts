// The SPL Memos a Horagon swap may carry. `horagon:bot`, with no accounts: a client adds it to
// declare itself a bot (spec 4.2, docs/metrics.md bot rule (a)); the sponsor allows exactly this
// instruction and no other Memo. `agent:<name>`: an outside agent (packages/agent-kit) names
// itself after the bot memo, on a transaction it pays for itself (never a sponsored one).
import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { Buffer } from 'buffer'
import { HoragonError } from '../errors'

/** SPL Memo v2. The v1 program (`Memo1Uhk…`) is a different program and is never allowed. */
export const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')
export const BOT_MEMO = 'horagon:bot'
const BOT_MEMO_BYTES = Buffer.from(BOT_MEMO, 'utf8')

export function botMemoIx(): TransactionInstruction {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [],
    data: Buffer.from(BOT_MEMO_BYTES),
  })
}

/** The instruction is the bot memo: Memo v2, no accounts, data exactly `horagon:bot`. */
export function isBotMemoInstruction(
  programId: PublicKey,
  accountCount: number,
  data: Uint8Array,
): boolean {
  return (
    programId.equals(MEMO_PROGRAM_ID) &&
    accountCount === 0 &&
    data.length === BOT_MEMO_BYTES.length &&
    BOT_MEMO_BYTES.every((byte, i) => data[i] === byte)
  )
}

/** An outside agent's memo is this prefix and its name: `agent:follow-model`. */
export const AGENT_MEMO_PREFIX = 'agent:'
/** 1 to 32 characters: lower-case letters, digits and inner dashes. */
export const AGENT_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/

/**
 * Names no outside agent may take, so a label can never pass for Horagon's own wallets or for a
 * class of counterparty: these, and (isValidAgentName) any name that contains `horagon` or starts
 * with `reference` or `team`.
 */
export const RESERVED_AGENT_NAMES: ReadonlySet<string> = new Set([
  'bot',
  'fan',
  'team',
  'reference',
  'reference-agent',
])

/** Whether a name is reserved: listed, or it contains `horagon`, or starts with `reference` or `team`. */
export function isReservedAgentName(name: string): boolean {
  return (
    RESERVED_AGENT_NAMES.has(name) ||
    name.includes('horagon') ||
    name.startsWith('reference') ||
    name.startsWith('team')
  )
}

/** A name an outside agent may sign its swaps with: the pattern, and not reserved. */
export function isValidAgentName(name: string): boolean {
  return AGENT_NAME_RE.test(name) && !isReservedAgentName(name)
}

/** The `agent:<name>` memo: Memo v2, no accounts. Throws INVALID_INPUT on a bad or reserved name. */
export function agentMemoIx(name: string): TransactionInstruction {
  if (!isValidAgentName(name)) {
    throw new HoragonError('INVALID_INPUT', `Not a usable agent name: ${JSON.stringify(name)}`, {
      hint: "Use 1 to 32 lower-case letters, digits or inner dashes; not bot or fan, no 'horagon' anywhere, and not starting with 'reference' or 'team'.",
    })
  }
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [],
    data: Buffer.from(`${AGENT_MEMO_PREFIX}${name}`, 'utf8'),
  })
}

/**
 * The agent name an instruction declares, or null: only Memo v2 with no accounts whose data is
 * exactly `agent:` and a valid, unreserved name (valid UTF-8, no other bytes).
 */
export function parseAgentMemo(
  programId: PublicKey,
  accountCount: number,
  data: Uint8Array,
): string | null {
  if (!programId.equals(MEMO_PROGRAM_ID) || accountCount !== 0) return null
  // Longest possible memo: the prefix and 32 characters, all ASCII.
  if (data.length <= AGENT_MEMO_PREFIX.length || data.length > AGENT_MEMO_PREFIX.length + 32) {
    return null
  }
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return null
  }
  if (!text.startsWith(AGENT_MEMO_PREFIX)) return null
  const name = text.slice(AGENT_MEMO_PREFIX.length)
  return isValidAgentName(name) ? name : null
}
