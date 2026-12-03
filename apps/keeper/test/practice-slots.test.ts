// R8, K1: the Practice slots, on the minute, one spacing (42 min) after the last run's slot.
import { DEFAULT_DISPUTE_WINDOW_SECS } from '@horagon/sdk'
import { describe, expect, it } from 'vitest'
import { PRACTICE_LEAD_SECS, PRACTICE_TIMINGS } from '../src/practice/runs'
import {
  dueSlot,
  nextSlot,
  PRACTICE_FOOTPRINT_SECS,
  PRACTICE_NBA_CLEAR_SECS,
  PRACTICE_NBA_MARGIN_SECS,
  PRACTICE_SLOT_GRACE_SECS,
  PRACTICE_SLOT_SECS,
  PRACTICE_SPACING_SECS,
  slotOf,
  spacedFrom,
} from '../src/practice/slots'

const at = (iso: string) => Date.parse(iso) / 1000

describe('Practice slots', () => {
  it('holds a run for its footprint: the lead, end_ts, the dispute window and a minute', () => {
    expect(PRACTICE_SLOT_SECS).toBe(60)
    expect(PRACTICE_LEAD_SECS).toBe(600)
    expect(PRACTICE_TIMINGS.endOffsetSecs).toBe(1_800)
    expect(DEFAULT_DISPUTE_WINDOW_SECS).toBe(900)
    expect(PRACTICE_FOOTPRINT_SECS).toBe(3_360)
    expect(PRACTICE_SLOT_GRACE_SECS).toBe(600)
  })

  it('spaces runs 42 min apart: inside the footprint, after the longest market has halted', () => {
    expect(PRACTICE_SPACING_SECS).toBe(2_520)
    expect(PRACTICE_SPACING_SECS).toBeLessThan(PRACTICE_FOOTPRINT_SECS)
    // The longest recording halts 29.5 min after its tip-off: 39.5 min from its slot, so the
    // next market never opens beside a market that still trades (practice-cadence.test.ts).
    expect(PRACTICE_SPACING_SECS).toBeGreaterThan(PRACTICE_LEAD_SECS + 29.5 * 60 + 60)
    // Only the last run settles beside a new one: the one before it is finalized by then.
    expect(2 * PRACTICE_SPACING_SECS).toBeGreaterThan(PRACTICE_FOOTPRINT_SECS)
  })

  it('clears an NBA window by a whole footprint and the grace: 66 min', () => {
    // A run the grace still counts as on time is finalized before the night's first NBA create.
    expect(PRACTICE_NBA_MARGIN_SECS).toBe(600)
    expect(PRACTICE_NBA_MARGIN_SECS).toBeGreaterThanOrEqual(PRACTICE_SLOT_GRACE_SECS)
    expect(PRACTICE_NBA_CLEAR_SECS).toBe(3_960)
    // A run settles inside the NBA clearance, so the NBA skip covers its whole footprint.
    expect(PRACTICE_FOOTPRINT_SECS).toBeLessThan(PRACTICE_NBA_CLEAR_SECS)
  })

  it('has every minute due with no run behind it, at any hour of the UTC day', () => {
    expect(dueSlot(at('2026-12-09T00:00:00Z'), [])).toBe(at('2026-12-09T00:00:00Z'))
    expect(dueSlot(at('2026-12-09T03:17:42Z'), [])).toBe(at('2026-12-09T03:17:00Z'))
    expect(dueSlot(at('2026-12-09T23:59:59Z'), [])).toBe(at('2026-12-09T23:59:00Z'))
  })

  it('holds the slots inside one spacing of the last run back, measured from its slot', () => {
    // A run that started 3 s into its 12:00 slot frees 12:42, not 12:43.
    const run = at('2026-12-09T12:00:03Z')
    expect(slotOf(run)).toBe(at('2026-12-09T12:00:00Z'))
    expect(spacedFrom([run])).toBe(at('2026-12-09T12:42:00Z'))
    expect(dueSlot(at('2026-12-09T12:00:30Z'), [run])).toBeNull()
    expect(dueSlot(at('2026-12-09T12:41:59Z'), [run])).toBeNull()
    expect(dueSlot(at('2026-12-09T12:42:00Z'), [run])).toBe(at('2026-12-09T12:42:00Z'))
    // The latest run counts; older ones are long past.
    expect(spacedFrom([at('2026-12-09T09:00:00Z'), run])).toBe(at('2026-12-09T12:42:00Z'))
  })

  it('lists the next slot strictly after the one holding now, across midnight', () => {
    expect(nextSlot(at('2026-12-09T10:00:00Z'), [])).toBe(at('2026-12-09T10:01:00Z'))
    expect(nextSlot(at('2026-12-09T23:59:30Z'), [])).toBe(at('2026-12-10T00:00:00Z'))
    const run = at('2026-12-09T23:30:00Z')
    expect(nextSlot(at('2026-12-09T23:31:00Z'), [run])).toBe(at('2026-12-10T00:12:00Z'))
  })
})
