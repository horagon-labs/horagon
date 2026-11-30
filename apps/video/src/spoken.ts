// What the voice reads for a line of the script. The caption keeps its no-break spaces and the
// agent's name as written; the voice gets plain spaces, "horagon bot", and the zone spelled out
// ("E T"), so it never reads a colon or says "et". These are the rules the voice was generated
// with: a change here makes every recorded line stale (voice.ts, voiceProblems).
export function spoken(text: string): string {
  return text
    .replace(/ /g, ' ')
    .replace(/horagon:bot/g, 'horagon bot')
    .replace(/, ET\./g, ', E T.')
}
