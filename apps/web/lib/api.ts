// The full API client of the web app: same-origin API v1 (app/api/v1), never RPC, every answer
// checked with the SDK's zod schemas. The page's connect-src follows the same base (lib/csp.ts).
// `/` never loads it on first paint: its three browser calls go through lib/api-lean.ts (S3), and
// a claim or the faucet loads this module with the signer.
import { HoragonClient } from '@horagon/sdk/client'
import { API_BASE } from './csp'

export const api = new HoragonClient({
  baseUrl: API_BASE,
  retries: 1,
})
