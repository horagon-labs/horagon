// Types of scripts/lib/serve.mjs. Keep it in step with the script.

export const WEB_DIR: string
export const DEFAULT_PORT: number
export function serverEnv(
  port: number,
  base?: Record<string, string | undefined>,
): Record<string, string>
export function startServer(options?: {
  port?: number
  timeoutMs?: number
}): Promise<{ url: string; stop: () => Promise<void> }>
