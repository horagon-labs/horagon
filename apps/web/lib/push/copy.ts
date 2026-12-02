// The words of the ping switch in "Follow teams" (docs/clutch-window.md 11.1), and the two numbers
// they quote. The numbers are copied here, not imported: an SDK value would bring the SDK into the
// first load of `/`. test/push-copy.test.ts pins them to CLUTCH_DEFAULTS. Pure, no imports.

/** The largest score margin that counts as close (CLUTCH_DEFAULTS.maxMargin). */
export const CLOSE_MARGIN = 6
/** Minutes left in Q4 or overtime at or under which a game counts as close (maxClockSecs / 60). */
export const CLOSE_MINUTES = 5
/** The most team codes one browser's pings follow (PushTeamsSchema). */
export const PING_TEAMS_MAX = 30
/** The most teams the status line names before it counts them. */
const NAMED_MAX = 3

/** The switch's stable accessible name. */
export const PING_SWITCH = 'Ping me when a followed game gets close'

export const PING_COPY = {
  ios: 'On iPhone or iPad, add Horagon to your Home Screen and open it from there to turn pings on. The Home Screen app keeps its own follows and play wallet: export your key first to keep it.',
  unsupported: 'This browser cannot receive pings.',
  needFollow: 'Follow a team first.',
  asking: 'Waiting for your browser…',
  noAnswer: 'No answer from the browser. Pings stay off.',
  saving: 'Saving…',
  denied:
    'Pings are blocked for Horagon in this browser. Allow notifications for this site, then reload.',
  full: 'Pings are full for now. Your follows still work.',
  error: 'Pings could not be turned on.',
  offError:
    'Pings are still on in this browser: turning them off did not finish. Press the switch to try again.',
  retry: 'Try again',
  rule: `At most one ping per game, when a team you follow is within ${CLOSE_MARGIN} points with ${CLOSE_MINUTES} minutes or less to play.`,
  privacy:
    "No account and no email. Horagon keeps this browser's push address, the teams you follow and the games it pinged; Turn off deletes them.",
} as const

/** The closed panel's summary after "Following MEM, TOR". */
export const PINGS_ON_SUFFIX = ' · pings on'

/** "MEM, PHI", or "12 teams" past three. */
export function teamsText(teams: readonly string[]): string {
  return teams.length > NAMED_MAX ? `${teams.length} teams` : teams.join(', ')
}

/** "Pings on · MEM, PHI" (11.1, state on). */
export const onText = (teams: readonly string[]): string => `Pings on · ${teamsText(teams)}`

/** The one local notification after turning on: it proves the system shows them. */
export const sampleText = (teams: readonly string[]): string =>
  `Pings on for ${teamsText(teams)}. This is what one looks like.`

/** 429: pings stay as they were, and the change retries after `retry-after`. */
export function rateText(retryAfterSecs: number): string {
  const min = Math.max(1, Math.ceil(retryAfterSecs / 60))
  return `Too many changes for now. Pings stay as they were; this retries in ${min} min.`
}
