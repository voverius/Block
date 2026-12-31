import type { ReactNode } from 'react'
import { syncer, useDataState, useSyncStatus } from '../app'
import { signIn } from '../data/auth'
import { Button } from './controls'
import { passGate } from '../lib/gate'
import { SignInScreen } from './SignInScreen'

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
  if (state === 'failed' && sync.state === 'signed-out') {
    return <SignInScreen onSignIn={() => signIn(sync.loginUrl)} />
  }
  if (state === 'failed' && sync.state === 'gated') {
    return (
      <div className="dg" role="alert">
        <p className="dg-title">Sign in to load your data</p>
        <p className="dg-sub">Your sign-in to this address has expired.</p>
        <Button onClick={passGate}>Sign in</Button>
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
