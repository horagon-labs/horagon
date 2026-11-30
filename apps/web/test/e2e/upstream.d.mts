// Types of test/e2e/upstream.mjs. Keep it in step with the script.

export const E2E_NOW: string
export const LAST_NIGHT: string
export function startUpstream(options: {
  port: number
  now?: string
}): Promise<{ url: string; stop: () => Promise<void> }>
export function answer(
  path: string,
  search: URLSearchParams,
  scenario: string,
  now: number,
): { body: unknown; delay?: number; status?: number } | null
