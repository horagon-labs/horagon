'use client'
// /practice "Get ready" (first-screen v2 §7.3, §10): between runs, the one thing to do now is to
// get the play money, so the wallet is ready at tip-off. The 18+ box first, inline, then one tap
// on the faucet (the wallet's own `requestFaucet`, which creates a missing play wallet once the box
// is ticked). After it lands, the balance says the wallet is ready. The play wallet's code loads
// with the tap (R5c), never with the page.
import { useState } from 'react'
import { DISABLED } from '../lib/chrono/controls'
import { FAUCET_BUTTON } from '../lib/faucet-copy'
import { usdc } from '../lib/format'
import { WALLET_PREPARING } from '../lib/wallet-copy'
import { AgeCheckbox } from './age-dialog'
import { ErrorText } from './error-text'
import { useWallet } from './wallet'

/** The line under the faucet (§7.3): what play mUSDC is, once per screen. */
export const PLAY_MUSDC_IS = 'play mUSDC is free and has no real value'

export function PracticeReady() {
  const w = useWallet()
  const [ticked, setTicked] = useState(false)
  // The box shows until this device ticked it once (the flag never leaves it, lib/burner.ts).
  const ask = w.loaded && w.ageNeeded
  const balance = w.portfolio?.wallet === w.address ? w.portfolio?.usdcBalance : undefined
  const ready = balance != null && Number(balance) > 0
  return (
    <div className="space-y-3" data-practice-ready>
      {ready ? (
        <p className="text-15 font-medium text-ink" role="status" data-ready>
          {`You are ready: ${usdc(balance ?? '0')} play mUSDC`}
        </p>
      ) : (
        <>
          {ask && <AgeCheckbox checked={ticked} onChange={setTicked} />}
          <button
            type="button"
            disabled={w.funding || w.preparing || (ask && !ticked)}
            onPointerDown={w.prepare}
            onClick={() => w.requestFaucet(ask ? ticked : undefined)}
            className={`flex h-12 w-full items-center justify-center rounded-card bg-ink px-5 text-15 font-medium text-surface-raised ${DISABLED}`}
          >
            {w.funding ? 'Requesting…' : w.preparing ? WALLET_PREPARING : FAUCET_BUTTON}
          </button>
          {ask && !ticked && (
            <p className="text-13 text-ink-muted">Tick the box above to get your play mUSDC.</p>
          )}
        </>
      )}
      {w.fundNote && !ready && (
        <p className="text-13 text-ink" role="status">
          {w.fundNote}
        </p>
      )}
      <ErrorText error={w.fundError} />
      <p className="text-12 text-ink-muted">{PLAY_MUSDC_IS}</p>
    </div>
  )
}
