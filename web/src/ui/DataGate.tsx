import type { ReactNode } from 'react'
import { syncer, useDataState, useSyncStatus } from '../app'
import { Button } from './controls'
import { signIn } from '../lib/signIn'

/**
 * Holds a page back until this device has its data: only on its very first open. That takes well
 * under a second, so the page stays plain meanwhile (no loading message, no zeros or "empty");
 * a failure with Retry shows if the data cannot be fetched.
 */
export function DataGate({ children }: { children: ReactNode }) {
  const state = useDataState()
  const sync = useSyncStatus()
  if (state === 'ready') return <>{children}</>
  if (state === 'failed' && sync.state === 'gated') {
    return (
      <div className="dg" role="alert">
        <p className="dg-title">Sign in to load your data</p>
        <p className="dg-sub">Your sign-in to this address has expired.</p>
        <Button onClick={signIn}>Sign in</Button>
      </div>
    )
  }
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
