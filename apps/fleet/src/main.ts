// The fleet process (systemd user unit horagon-fleet, docs/runbook.md "Fleet"). Start checks first
// (docs/fleet-and-proof.md 3.6): any failure logs one line naming it. A refusal exits 0, so
// systemd's Restart=on-failure leaves it down; a failure that may pass by itself (an RPC or API
// read) exits 75, so systemd tries again. Then one tick every 20 s until SIGTERM, which
// ends the process after the round in flight. Keys are read from disk and never printed: only
// public keys are logged.
import { HoragonClient, PLAY_MONEY_NOTICE } from '@horagon/sdk'
import { Connection } from '@solana/web3.js'
import { cachedApi } from './api-cache'
import { FLEET_RUN, loadConfig } from './config'
import { Fleet, prepare } from './fleet'
import { utc } from './utc'

/** The exit code of a start check that may pass on a retry (EX_TEMPFAIL). */
export const RETRY_EXIT = 75

const log = (line: string) => console.log(line)
const now = () => Math.floor(Date.now() / 1000)

async function main(): Promise<number> {
  log(PLAY_MONEY_NOTICE)
  let config: ReturnType<typeof loadConfig>
  try {
    config = loadConfig(process.env)
  } catch (err) {
    log(`fleet refused to start: ${(err as Error).message}`)
    return 0
  }
  if (!config.enabled) {
    log('fleet disabled: FLEET_ENABLED is not 1')
    return 0
  }
  const connection = new Connection(config.rpcUrl, 'confirmed')
  const client = new HoragonClient({ baseUrl: config.apiUrl })
  const publicList = async () => (await client.agents()).fleetWallets ?? null
  const ready = await prepare(config, connection, undefined, publicList)
  if (!ready.ok) {
    log(`fleet ${ready.retry ? 'could not start, retrying' : 'refused to start'}: ${ready.reason}`)
    return ready.retry ? RETRY_EXIT : 0
  }
  const { keys, attestor, ledgers, release } = ready.prepared
  let ending = false
  let wake: (() => void) | null = null
  const end = () => {
    ending = true
    wake?.()
  }
  process.once('SIGTERM', end)
  process.once('SIGINT', end)
  try {
    const api = cachedApi(client)
    const fleet = new Fleet({
      config,
      api,
      connection,
      keys,
      attestor,
      ledgers,
      now,
      log,
      ending: () => ending,
      publicList,
    })
    log(
      `${utc(now())} fleet ${config.live ? 'LIVE' : 'dry run (nothing is sent)'}: ${config.agents.length} agents, caps ${FLEET_RUN.caps.perSwap} mUSDC per swap, ${FLEET_RUN.caps.perGame} mUSDC and ${FLEET_RUN.caps.swapsPerGame} swaps per game each, one fleet swap per market per ${config.marketGapSecs} s`,
    )
    for (const [name, key] of keys) log(`  ${name} ${key.publicKey.toBase58()}`)
    while (!ending) {
      try {
        await fleet.tick()
      } catch (err) {
        log(`${utc(now())} tick failed: ${(err as Error).message}`)
      }
      if (ending) break
      await new Promise<void>((done) => {
        const t = setTimeout(done, FLEET_RUN.intervalSecs * 1000)
        wake = () => {
          clearTimeout(t)
          done()
        }
      })
      wake = null
    }
    log(`${utc(now())} fleet stopped`)
    return 0
  } finally {
    release()
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    log(`fleet stopped on an error: ${(err as Error).message}`)
    process.exit(1)
  },
)
