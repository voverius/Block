import { useEffect, useState } from 'react'
import { syncer, useSyncStatus } from '../app'
import { signOut, signedInEmail } from '../data/auth'
import { askWho } from '../data/session'
import { person, storedPeople } from '../lib/person'
import { Button, showToast } from './controls'

/**
 * Settings › Account: who is using Block where several people can, and the sign-in when login is
 * on and this browser is signed in.
 */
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
  // Signed in with Google there is one person here; at a home address, everyone.
  const several = storedPeople().length > 1 ? person : null
  if (!email && !several) return null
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
      {several && (
        <div className="st-row">
          <div className="st-label">
            <span>Using as {several.name}</span>
            <span className="st-sub">Unsent changes stay in your own copy on this device.</span>
          </div>
          <div className="st-ctl">
            <Button onClick={askWho}>Switch</Button>
          </div>
        </div>
      )}
      {email && (
        <>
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
        </>
      )}
    </section>
  )
}
