import { useEffect, useState } from 'react'
import { syncer, useSyncStatus } from '../app'
import { signOut, signedInEmail } from '../data/auth'
import { Button, showToast } from './controls'

/** Settings › Account: only there when login is on and this browser is signed in. */
export function AccountSection() {
  // Looked up again when the session ends or comes back.
  const signedOut = useSyncStatus().state === 'signed-out'
  const [email, setEmail] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let stale = false
    void signedInEmail().then((found) => !stale && setEmail(found))
    return () => {
      stale = true
    }
  }, [signedOut])
  if (!email) return null
  const leave = async () => {
    setBusy(true)
    try {
      await signOut()
      setEmail(null)
      // The next request is refused, which shows the Sign in control.
      await syncer.sync()
    } catch {
      showToast({ text: 'Could not sign out. Check the connection.', tone: 'error' })
    }
    setBusy(false)
  }
  return (
    <section className="st-sec" id="settings-account" aria-labelledby="st-account">
      <h2 id="st-account">Account</h2>
      <p className="st-hint">Signing out keeps the copy of your data on this device.</p>
      <div className="st-row">
        <div className="st-label">
          <span>Signed in as</span>
        </div>
        <div className="st-ctl">
          <span>{email}</span>
        </div>
      </div>
      <div className="st-actions">
        <Button onClick={() => void leave()} pending={busy}>
          Sign out
        </Button>
      </div>
    </section>
  )
}
