// A long id in full (first screen v2 §8.4, skill §3.2): a program id, an address, a signature or
// a hash, never shortened, because a shortened id invites an address-poisoning look-alike. Mono
// 13 in groups of 4 spaced 0.5ch apart, 8 groups to a row and 4 below, under a hanging label, so
// two ids compare row by row. The rule reads the groups' own column, not the viewport: 8 groups
// (36ch of mono 13, about 281 px) need a 284 px column, so a card inside a 360 px screen gets
// 4 groups to a row deliberately rather than a ragged 7. The drawn groups are aria-hidden and sit with no
// space between them, so selecting them copies the id exactly; one visually hidden full copy is
// what a screen reader reads. No hooks: a server page ships it as HTML only.
import { Glyph } from './glyph'

/** The id cut into groups of 4 (the last may be shorter). */
export function idGroups(value: string): string[] {
  return value.match(/.{1,4}/g) ?? []
}

export function LongId({
  value,
  label,
  href,
  linkText = 'See it on the explorer',
  marked,
}: {
  value: string
  /** The hanging label, in the UI voice. */
  label?: string
  /** An explorer link built from the id (explorerAddress, explorerTx), never from data. */
  href?: string
  linkText?: string
  /**
   * Groups (0-based) that differ from the value this one is compared with: underlined in the
   * error rule, so the difference reads by shape as well as by colour (the result read's hash).
   */
  marked?: readonly number[]
}) {
  return (
    <div
      className="grid grid-cols-[minmax(0,auto)] gap-1 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-x-4"
      data-long-id={value}
    >
      {label && <p className="text-13 text-ink-muted">{label}</p>}
      <div className="@container min-w-0 space-y-1">
        <p className="sr-only">{value}</p>
        <p
          aria-hidden="true"
          className="ledger max-w-[18ch] text-13 leading-6 text-ink @min-[284px]:max-w-[36ch]"
          data-groups
        >
          {idGroups(value).map((g, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: a group's place is its identity.
              key={i}
              className={
                marked?.includes(i)
                  ? 'mr-[0.5ch] inline-block text-error underline decoration-error decoration-2 underline-offset-4'
                  : 'mr-[0.5ch] inline-block'
              }
              data-marked={marked?.includes(i) ? '' : undefined}
            >
              {g}
            </span>
          ))}
        </p>
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-1 text-13 text-ink underline underline-offset-4"
          >
            {linkText}
            <Glyph name="arrow-out" />
          </a>
        )}
      </div>
    </div>
  )
}
