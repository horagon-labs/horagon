// The privacy facts (first screen v2 §5.6), at the end of <main> on every page: mono 12,
// ink-muted. Each fact is shown by a test before it ships (test/e2e/trust.spec.ts): no request to
// another origin, no Set-Cookie on any route and an empty document.cookie, fonts from
// /_next/static/media, and no request that carries the stored play key. One fact a line below lg,
// one line from lg, so a separator never hangs at a line's end.

export const FOOTER_FACTS = [
  'No trackers',
  'No analytics',
  'No cookies',
  'Fonts served from this site',
  "Your play wallet's key stays in this browser",
] as const

export function SiteFooter() {
  return (
    <footer className="mt-12 border-t border-rule-faint pt-4 print:hidden" data-footer-facts>
      <h2 className="sr-only">Privacy</h2>
      <ul className="ledger text-12 leading-5 text-ink-muted lg:flex lg:flex-wrap">
        {FOOTER_FACTS.map((fact, i) => (
          <li key={fact}>
            {i > 0 && (
              <span aria-hidden="true" className="hidden whitespace-pre lg:inline">
                {' · '}
              </span>
            )}
            {fact}
          </li>
        ))}
      </ul>
    </footer>
  )
}
