// The faucet's two button labels (audit 13: one CTA, no crypto jargon), apart from
// lib/wallet-copy.ts: only the crown, the pusher and the wallet sheet show them, so they stay out
// of the layout's chunk that every page loads (first screen v2 §11: S10 adds 0 B of client JS).
// The amount is glued (lib/glue.ts): "1,000 play mUSDC" never breaks across a line.

/**
 * The faucet's button. The pm-AMM devnet faucet grants 1,000 mUSDC a claim (S5, lib/faucet.ts
 * reports what it really added).
 */
export const FAUCET_BUTTON = 'Get 1,000 play mUSDC'

/** The crown's first button for a device with no wallet yet (R5): it creates one and funds it. */
export const SET_UP_BUTTON = 'Get 1,000 play mUSDC to start'
