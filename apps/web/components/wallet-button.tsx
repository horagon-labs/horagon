'use client'
// Header wallet: balance and address; the sheet has test funds, positions, Export and Import.
// The sheet opens by itself when the 18+ gate has just created a wallet: it starts empty, so
// the faucet comes first. The YourHour chip opens it at the positions (Chronometer spec 3.2).
// The set-up button (SET_UP_WALLET) waits for the wallet's key code on its first tap (R5c): it
// says so, and a load that fails says so beside it.
import dynamic from 'next/dynamic'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { shortKey, usdc } from '../lib/format'
import { SET_UP_WALLET, SOMETHING_WRONG, WALLET_PREPARING } from '../lib/wallet-copy'
import { NightChip } from './chrono/night-chip'
import { YourHour } from './chrono/your-hour'
import { useWallet } from './wallet'

// The sheet's body loads on the first open (R5): it is not part of a page's first load.
const WalletSheet = dynamic(() => import('./wallet-sheet'), {
  ssr: false,
  loading: () => <p className="text-13 text-ash-400">Loading the wallet…</p>,
})

/** `entry`: YourHour's ◆, rendered by the layout on the server (components/board-glyphs.tsx). */
export function WalletButton({ entry }: { entry: ReactNode }) {
  const { loaded, address, walletsCreated, portfolio, openGate, preparing } = useWallet()
  const [failed, setFailed] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const [sheet, setSheet] = useState<{ atPositions: boolean } | null>(null)
  const seenCreated = useRef(walletsCreated)

  function open(atPositions: boolean) {
    setSheet({ atPositions })
    const d = dialog.current
    if (d && !d.open) d.showModal()
  }

  useEffect(() => {
    if (walletsCreated === seenCreated.current) return
    seenCreated.current = walletsCreated
    setSheet({ atPositions: false })
    const d = dialog.current
    if (d && !d.open) d.showModal()
  }, [walletsCreated])

  if (!loaded) return <span className="text-13 text-ash-400">Wallet…</span>
  if (!address) {
    return (
      <div className="flex flex-col items-end">
        <button
          type="button"
          disabled={preparing}
          onClick={() => {
            setFailed(false)
            openGate().catch(() => setFailed(true))
          }}
          className="min-h-11 rounded-full border border-line px-4 text-13 text-brass-400 disabled:opacity-50"
        >
          {preparing ? WALLET_PREPARING : SET_UP_WALLET}
        </button>
        {failed && (
          <p role="alert" className="pb-1 text-right text-12 text-red-400">
            {SOMETHING_WRONG}
          </p>
        )}
      </div>
    )
  }

  const balance = portfolio?.usdcBalance
  const own = portfolio?.wallet === address ? portfolio : undefined
  // The night chip (R7) only while the API sends the nights (FLAG_ME on). Below sm the night
  // chip, YourHour and the address are hidden so the header never wraps: My Game-day shows the
  // nights, and the sheet the positions and the address.
  const nights = own?.nights
  return (
    <div className="flex items-center gap-2">
      {nights !== undefined && <NightChip nights={nights} className="hidden sm:inline-flex" />}
      <YourHour
        portfolio={own}
        onOpen={() => open(true)}
        mark={entry}
        className="hidden sm:inline-flex"
      />
      <button
        type="button"
        onClick={() => open(false)}
        className="min-h-11 shrink-0 whitespace-nowrap rounded-full border border-line px-3 font-mono text-13 text-ivory-100 tabular-nums"
      >
        {/* The balance lands after the first paint: its box is held at 9ch (up to 99,999.99),
            so the chip does not widen and push the header when the portfolio answers, and the
            number arrives as a new node in place of the dash rather than as the dash's text
            moving left (CLS 0). */}
        <span className="inline-block min-w-[9ch] text-right">
          {balance === undefined || balance === null ? (
            <span key="none">–</span>
          ) : (
            <span key="balance">{usdc(balance)}</span>
          )}
        </span>{' '}
        mUSDC
        <span className="hidden sm:inline"> · {shortKey(address)}</span>
      </button>
      <dialog
        ref={dialog}
        aria-label="Play wallet"
        onClose={() => setSheet(null)}
        className="m-auto w-[min(32rem,calc(100%-2rem))] rounded-face border border-ash-400 bg-enamel-900 p-5 text-ivory-100 backdrop:bg-ivory-100/30"
      >
        {sheet && (
          <WalletSheet atPositions={sheet.atPositions} onClose={() => dialog.current?.close()} />
        )}
      </dialog>
    </div>
  )
}
