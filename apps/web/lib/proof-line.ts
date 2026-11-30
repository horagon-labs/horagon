// The proof line's words (first screen v2 §5.1, R28): where the guarantee lives, measured, in one
// line at the top of every page. `{final}` is GET /record's count of results final on chain,
// never paired with `markets` as "N of M" (markets count from creation, so some are not final
// yet). With no count in this process, or none final, the cold variant makes no universal
// claim: it invites a check. The narrow variant fits 36 characters (test/proof-line.test.tsx).
import type { RecordResponse } from '@horagon/sdk'

export interface ProofLineCopy {
  /** Wide (md and up): the claim, with the check and limits links after it. */
  wide: { claim: string; check: string }
  /** Narrow: the claim is itself the check link, then the limits link. */
  narrow: { claim: string }
  /** The limits link's words, the same at every width. */
  limits: string
  cold: boolean
}

export const LIMITS_LINK = 'limits'
export const CHECK_LINK = 'check one'

export function proofLineCopy(record: RecordResponse | null): ProofLineCopy {
  const final = record?.final ?? 0
  if (final <= 0) {
    return {
      wide: { claim: 'Each result on chain carries its evidence hash', check: CHECK_LINK },
      narrow: { claim: 'Check a result on chain' },
      limits: LIMITS_LINK,
      cold: true,
    }
  }
  const one = final === 1
  const counted = one ? '1 result final on chain' : `${final} results final on chain`
  return {
    wide: {
      claim: `${counted}, ${one ? 'with' : 'each with'} its evidence hash`,
      check: CHECK_LINK,
    },
    narrow: { claim: counted },
    limits: LIMITS_LINK,
    cold: false,
  }
}

/** A variant's whole text as a reader sees it, the separators included. */
export function proofLineText(c: ProofLineCopy, variant: 'wide' | 'narrow'): string {
  return variant === 'wide'
    ? `${c.wide.claim} · ${c.wide.check} · ${c.limits}`
    : `${c.narrow.claim} · ${c.limits}`
}
