// Who sent a swap, by the rules of docs/metrics.md in their order: the reference agent (its wallet
// exactly, whatever the memo), another listed team wallet, a bot (the `horagon:bot` memo, or 20
// swaps within 300 s on this game), then a fan. The team list is docs/metrics-wallets.json itself,
// bundled at build time, so it cannot drift from the file the fan count reads.
import { REFERENCE_AGENT_WALLET } from '@horagon/sdk'
import wallets from '../../../docs/metrics-wallets.json'

export type WalletClass = 'agent' | 'fan' | 'other'

export const TEAM_WALLETS: ReadonlySet<string> = new Set(
  (wallets as { teamWallets: Array<{ pubkey: string }> }).teamWallets.map((w) => w.pubkey),
)

/** docs/metrics.md bot rule (b). */
export const BOT_RATE = { swaps: 20, seconds: 300 } as const

export function isRateBot(blockTimes: readonly number[]): boolean {
  const times = [...blockTimes].sort((a, b) => a - b)
  const span = BOT_RATE.swaps - 1
  for (let i = 0; i + span < times.length; i++) {
    if ((times[i + span] as number) - (times[i] as number) < BOT_RATE.seconds) return true
  }
  return false
}

export interface SwapForClass {
  wallet: string
  blockTime: number
  botMemo: boolean
}

/**
 * Each wallet's class from this game's swaps. A wallet that sent the memo only on another market
 * is a fan here but `other` in the API's tally (which reads every market): why_did_price_move
 * shows the API's tally next to this one and says so in its fan line whenever this read finds
 * more fan swaps than the API counts (see `fanSentence`).
 */
export function classifyWallets(swaps: readonly SwapForClass[]): Map<string, WalletClass> {
  const byWallet = new Map<string, SwapForClass[]>()
  for (const s of swaps) {
    const list = byWallet.get(s.wallet)
    if (list) list.push(s)
    else byWallet.set(s.wallet, [s])
  }
  const out = new Map<string, WalletClass>()
  for (const [wallet, list] of byWallet) {
    if (wallet === REFERENCE_AGENT_WALLET) out.set(wallet, 'agent')
    else if (TEAM_WALLETS.has(wallet)) out.set(wallet, 'other')
    else if (list.some((s) => s.botMemo)) out.set(wallet, 'other')
    else if (isRateBot(list.map((s) => s.blockTime))) out.set(wallet, 'other')
    else out.set(wallet, 'fan')
  }
  return out
}
