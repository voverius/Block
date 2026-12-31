import type { ReactNode } from 'react'
import { syncer, useDataState, useSyncStatus } from '../app'
import { Button } from './controls'

/**
 * Holds a page back until this device has its data: only on its very first open. That takes well
 * under a second, so the page stays plain meanwhile (no loading message, no zeros or "empty");
 * a failure with Retry shows if the data cannot be fetched. `full`: also once after an upgrade,
 * for a page that would show or change what the server may know better (`useDataState`).
 */
export function DataGate({ full, children }: { full?: boolean; children: ReactNode }) {
  const state = useDataState(full)
  const sync = useSyncStatus()
  if (state === 'ready') return <>{children}</>
  // Block is about to close and ask for the sign-in.
  if (sync.state === 'signed-out' || sync.state === 'gated') return null
  if (state === 'failed') {
    return (
      <div className="dg" role="alert">
        <p className="dg-title">Could not load your data</p>
        <p className="dg-sub">
          {sync.state === 'offline'
            ? 'This device is offline or the server cannot be reached.'
            : `The server answered with an error${sync.error ? ` (${sync.error})` : ''}.`}{' '}
          Nothing is lost; it will retry by itself.
        </p>
        <Button onClick={() => void syncer.sync()}>Retry</Button>
      </div>
    )
  }
  return null
}
