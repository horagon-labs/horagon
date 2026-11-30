// The next Practice run's calendar file (first-screen v2 §7.3): /practice/calendar answers an .ics
// with one event at the next tip-off (lib/calendar.ts `practiceCalendar`), read in process through
// the API. 404 with the feature off or no run ahead; 503 when the schedule could not be read.
// force-dynamic: nothing here runs at build time, so the build opens no DB or RPC connection.
import { practiceCalendarResponse } from '../../../lib/calendar'
import { practiceNextTip } from '../../../lib/chrono/practice'
import { practiceRead } from '../../../lib/server/api'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  const now = Math.floor(Date.now() / 1000)
  const read = await practiceRead()
  if (read.kind === 'down') return practiceCalendarResponse(undefined, now)
  return practiceCalendarResponse(
    read.kind === 'ok' ? practiceNextTip(read.practice, now) : null,
    now,
  )
}
