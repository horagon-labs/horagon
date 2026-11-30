// Runs once when the server starts (first screen v2 §5.1, R28): one GET /record, so the proof
// line's first visitors read a count rather than the cold invitation. Not awaited by any request:
// the layout only peeks (lib/server/api.ts peekRecord), and a failed read is remembered for 30 s.
// Node only; the edge runtime (proxy.ts) holds no record.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { warmRecord } = await import('./lib/server/api')
  void warmRecord()
}
