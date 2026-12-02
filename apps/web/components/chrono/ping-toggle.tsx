'use client'
// "Ping me when a followed game gets close" (docs/clutch-window.md 11.1): one switch inside the
// "Follow teams" panel. Its first-load half is lib/push/state.ts (the state machine, PingControl)
// and lib/push/copy.ts: pure, no SDK value, no zod. The network half, lib/push/client.ts, comes
// with import() when the panel opens; that opening also reads the VAPID key once, so `/` makes no
// extra request on its first paint. The service worker registers only when a person turns pings
// on. One persistent role="status" carries every status line; the switch never takes `disabled`
// (focus would drop to the body), only aria-disabled, so focus stays on it after turning off.
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { PING_COPY, PING_SWITCH } from '../../lib/push/copy'
import {
  browserDeps,
  PingControl,
  type PushClient,
  pingBlocked,
  pingStatus,
} from '../../lib/push/state'

let clientLoad: Promise<PushClient> | null = null
/** The network half, once per page; a failed load is asked for again on the next try. */
function loadClient(): Promise<PushClient> {
  clientLoad ??= import('../../lib/push/client').catch((err: unknown) => {
    clientLoad = null
    throw err
  })
  return clientLoad
}

export interface PingToggleProps {
  /** Every stored follow (lib/follows.ts), already read from the browser. */
  follows: readonly string[]
  /** On or off, for the panel's summary ("Following MEM, TOR · pings on"). */
  onChange?: (on: boolean) => void
}

const MUTED = 'text-12 text-ink-muted'

export function PingToggle({ follows, onChange }: PingToggleProps) {
  const [ctl] = useState(() => new PingControl(browserDeps(loadClient)))
  const view = useSyncExternalStore(ctl.subscribe, ctl.snapshot, ctl.snapshot)
  const root = useRef<HTMLDivElement>(null)
  const describe = useId()
  const teamsKey = follows.join(',')

  useEffect(() => {
    ctl.onChange = onChange
  }, [ctl, onChange])

  // The browser alone first (iOS, support, the mirror), then the panel's opening asks the network.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the mirror is read once, on mount
  useEffect(() => {
    ctl.mount(follows)
    const details = root.current?.closest('details')
    const open = () => {
      if (details?.open) void ctl.open()
    }
    details?.addEventListener('toggle', open)
    open()
    return () => {
      details?.removeEventListener('toggle', open)
      ctl.dispose()
    }
  }, [ctl])

  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the follows' text
  useEffect(() => ctl.setFollows(follows), [ctl, teamsKey])

  const on = view.phase === 'on'
  const control = on || view.phase === 'off' || view.phase === 'asking' || view.phase === 'saving'
  const needFollow = control && !on && view.teams.length === 0
  const blocked = pingBlocked(view)
  return (
    <div
      ref={root}
      className={
        view.phase === 'hidden' ? '' : 'mt-3 max-w-md space-y-1 border-t border-rule-faint pt-2'
      }
      data-ping={view.phase}
    >
      {view.phase === 'ios' && <p className={MUTED}>{PING_COPY.ios}</p>}
      {view.phase === 'unsupported' && <p className={MUTED}>{PING_COPY.unsupported}</p>}
      {control && (
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-disabled={blocked || undefined}
          aria-describedby={needFollow ? describe : undefined}
          onClick={() => ctl.press()}
          className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-13 text-ink aria-disabled:cursor-default motion-safe:active:scale-[0.98]"
          data-ping-switch
        >
          <span>{PING_SWITCH}</span>
          {/* The track: ink and filled when on, an outlined rule when off. No motion (11.1). */}
          <span
            aria-hidden="true"
            className={`relative inline-flex h-6 w-10 shrink-0 rounded-full border ${on ? 'border-ink bg-ink' : 'border-rule bg-surface-raised'}${blocked ? ' opacity-60' : ''}`}
          >
            <span
              className={`absolute top-[3px] size-4 rounded-full ${on ? 'right-[3px] bg-surface-raised' : 'left-[3px] bg-ink-muted'}`}
            />
          </span>
        </button>
      )}
      {needFollow && (
        <p id={describe} className={MUTED}>
          {PING_COPY.needFollow}
        </p>
      )}
      <p role="status" className="text-12 text-ink" data-ping-status>
        {pingStatus(view)}
      </p>
      {view.retry && (
        <button
          type="button"
          onClick={() => ctl.retry()}
          className="min-h-11 rounded-card border border-rule px-4 text-13 text-ink hover:border-ink"
          data-ping-retry
        >
          {PING_COPY.retry}
        </button>
      )}
      {control && (
        <>
          <p className={MUTED}>{PING_COPY.rule}</p>
          <p className={MUTED}>{PING_COPY.privacy}</p>
        </>
      )}
    </div>
  )
}
