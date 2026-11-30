// R8, K1: the Practice slots, on the minute, one footprint (56 min) after the last run's slot.
import { DEFAULT_DISPUTE_WINDOW_SECS } from '@horagon/sdk'
import { describe, expect, it } from 'vitest'
import { PRACTICE_LEAD_SECS, PRACTICE_TIMINGS } from '../src/practice/runs'
import {
  dueSlot,
  nextSlot,
  PRACTICE_FOOTPRINT_SECS,
  PRACTICE_NBA_CLEAR_SECS,
  PRACTICE_SLOT_GRACE_SECS,
  PRACTICE_SLOT_SECS,
  slotOf,
  spacedFrom,
} from '../src/practice/slots'

const at = (iso: string) => Date.parse(iso) / 1000

describe('Practice slots', () => {
  it('spaces runs one footprint apart: the lead, end_ts, the dispute window and a minute', () => {
    expect(PRACTICE_SLOT_SECS).toBe(60)
    expect(PRACTICE_LEAD_SECS).toBe(600)
    expect(PRACTICE_TIMINGS.endOffsetSecs).toBe(1_800)
    expect(DEFAULT_DISPUTE_WINDOW_SECS).toBe(900)
    expect(PRACTICE_FOOTPRINT_SECS).toBe(3_360)
    // A run settles inside the NBA clearance, so the NBA skip covers its whole footprint.
    expect(PRACTICE_NBA_CLEAR_SECS).toBe(5_400)
    expect(PRACTICE_FOOTPRINT_SECS).toBeLessThan(PRACTICE_NBA_CLEAR_SECS)
    expect(PRACTICE_SLOT_GRACE_SECS).toBe(600)
  })

  it('has every minute due with no run behind it, at any hour of the UTC day', () => {
    expect(dueSlot(at('2026-12-09T00:00:00Z'), [])).toBe(at('2026-12-09T00:00:00Z'))
    expect(dueSlot(at('2026-12-09T03:17:42Z'), [])).toBe(at('2026-12-09T03:17:00Z'))
    expect(dueSlot(at('2026-12-09T23:59:59Z'), [])).toBe(at('2026-12-09T23:59:00Z'))
  })

  it('holds the slots inside the last run footprint back, measured from its slot', () => {
    // A run that started 3 s into its 12:00 slot frees 12:56, not 12:57.
    const run = at('2026-12-09T12:00:03Z')
    expect(slotOf(run)).toBe(at('2026-12-09T12:00:00Z'))
    expect(spacedFrom([run])).toBe(at('2026-12-09T12:56:00Z'))
    expect(dueSlot(at('2026-12-09T12:00:30Z'), [run])).toBeNull()
    expect(dueSlot(at('2026-12-09T12:55:59Z'), [run])).toBeNull()
    expect(dueSlot(at('2026-12-09T12:56:00Z'), [run])).toBe(at('2026-12-09T12:56:00Z'))
    // The latest run counts; older ones are long past.
    expect(spacedFrom([at('2026-12-09T09:00:00Z'), run])).toBe(at('2026-12-09T12:56:00Z'))
  })

  it('lists the next slot strictly after the one holding now, across midnight', () => {
    expect(nextSlot(at('2026-12-09T10:00:00Z'), [])).toBe(at('2026-12-09T10:01:00Z'))
    expect(nextSlot(at('2026-12-09T23:59:30Z'), [])).toBe(at('2026-12-10T00:00:00Z'))
    const run = at('2026-12-09T23:30:00Z')
    expect(nextSlot(at('2026-12-09T23:31:00Z'), [run])).toBe(at('2026-12-10T00:26:00Z'))
  })
})
