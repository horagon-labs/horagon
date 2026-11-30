// The proof line (first screen v2 §5.1, R28): one 24 px line above the sticky header on every page,
// so it scrolls away. Mono 12, ink-muted words, ink underlined links (never brass), a rule-faint
// hairline under it; it cannot be dismissed. Both variants are in the HTML and CSS picks one at
// md, so nothing shifts. Below 20rem it clips (overflow-clip-margin keeps a focus ring visible)
// and the page never scrolls sideways. The count is peeked by the layout (peekRecord), never
// awaited. Links are plain <a>: /verify loads as a new document with its own CSP (R33).
import type { RecordResponse } from '@horagon/sdk'
import { proofLineCopy } from '../lib/proof-line'
import { Glyph } from './glyph'

const LINK = 'text-ink underline underline-offset-2'

function Limits({ words }: { words: string }) {
  return (
    <a href="/limits" className={`${LINK} inline-flex items-center gap-0.5`}>
      {words}
      <Glyph name="arrow" />
    </a>
  )
}

export function ProofLine({ record }: { record: RecordResponse | null }) {
  const c = proofLineCopy(record)
  return (
    <aside
      aria-label="Proof"
      className="h-6 overflow-clip print:hidden border-b border-rule-faint bg-surface text-12 leading-6 whitespace-nowrap text-ink-muted [overflow-clip-margin:4px]"
      data-proof-line={c.cold ? 'cold' : 'count'}
    >
      <div className="ledger mx-auto max-w-6xl px-4">
        <p className="hidden md:block" data-variant="wide">
          {c.wide.claim} ·{' '}
          <a href="/verify" className={LINK}>
            {c.wide.check}
          </a>{' '}
          · <Limits words={c.limits} />
        </p>
        <p className="md:hidden" data-variant="narrow">
          <a href="/verify" className={LINK}>
            {c.narrow.claim}
          </a>{' '}
          · <Limits words={c.limits} />
        </p>
      </div>
    </aside>
  )
}
