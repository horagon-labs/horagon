/** Unix seconds as UTC, the kit's log format: 2026-12-03T01:02:03Z. */
export const utc = (secs: number) => `${new Date(secs * 1000).toISOString().slice(0, 19)}Z`
