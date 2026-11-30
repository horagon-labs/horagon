// Where the snapshots come from. Every number a render shows is read from these answers.

/** Horagon's public API. */
export const API_BASE = 'https://www.horagon.xyz/api/v1'

/** The public Solana devnet RPC the result checks read the accounts from. */
export const RPC_URL = 'https://api.devnet.solana.com'

/** The snapshot folder, under apps/video. */
export const DATA_DIR_NAME = 'data'

/** The ET dates snapshotted for the promo and the recaps. */
export const NIGHTS = ['2026-11-27', '2026-11-28', '2026-11-29'] as const
