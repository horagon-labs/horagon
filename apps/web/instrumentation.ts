// Runs once when the server starts (first screen v2 §5.1, R28): one GET /record and one GET /proof,
// so the proof line and the home page's proof strip read counts for their first visitors rather
// than the cold invitation. Not awaited by any request: the pages only peek (lib/server/api.ts
// peekRecord, peekProof), and a failed read is remembered for 30 s.
// Node only; the edge runtime (proxy.ts) holds no record.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { warmProof, warmRecord } = await import('./lib/server/api')
  void warmRecord()
  // The proof strip on / (docs/fleet-and-proof.md 4.6): peeked the same way.
  void warmProof()
}
