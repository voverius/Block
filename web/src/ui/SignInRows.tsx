import { useState } from 'react'
import { MIN_PASSWORD, linkGoogle, savePassword, unlinkGoogle } from '../data/auth'
import { atGoogleAddress } from '../lib/account'
import { recheck } from '../data/session'
import { isOwner, type Account } from '../lib/person'
import { ensurePush } from '../lib/push'
import { Fold } from './SettingsParts'
import { Button, Dialog, Field, showToast } from './controls'

/**
 * How whoever uses this page signs in: the password and the linked Google account. Where Block
 * asks nobody to sign in yet, the owner turns that on with a first password.
 */
export function SignInRows({ account, onNameless }: { account: Account; onNameless: () => void }) {
  const { person, signedIn, login, email, password, google } = account
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const run = async (change: () => Promise<string | null>) => {
    setBusy(true)
    const refused = await change()
    if (refused) showToast({ text: refused, tone: 'error' })
    else await recheck()
    setBusy(false)
  }
  const first = !login && isOwner
  if (!signedIn && !first) return null
  const here = atGoogleAddress(account)
  const ways = [password && 'Password', email && 'Google'].filter(Boolean).join(' and ')
  return (
    <>
      <Fold title="Signing in" value={ways || (first ? 'Off' : 'Not set')}>
        <div className="st-row">
          <div className="st-label">
            <span>Password</span>
            <span className="st-sub">
              {first
                ? 'Turns on signing in, for everyone and on every device.'
                : 'You sign in with your name and this password.'}
            </span>
          </div>
          <div className="st-ctl">
            <Button onClick={() => (person ? setAsking(true) : onNameless())}>
              {password ? 'Change password' : 'Set password'}
            </Button>
          </div>
        </div>
        {google && (
          <div className="st-row">
            <div className="st-label">
              <span>Google</span>
              <span className="st-sub">
                {email ?? (here ? 'Not linked' : `Open ${google.url} to link an account.`)}
              </span>
            </div>
            <div className="st-ctl">
              {email
                ? password &&
                  !google.fixed && (
                    <Button onClick={() => void run(unlinkGoogle)} pending={busy}>
                      Unlink
                    </Button>
                  )
                : here && (
                    <Button onClick={() => void run(linkGoogle)} pending={busy}>
                      Link Google
                    </Button>
                  )}
            </div>
          </div>
        )}
      </Fold>
      {asking && (
        <PasswordDialog
          name={person?.name ?? ''}
          has={password}
          first={first}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  )
}

function PasswordDialog({
  name,
  has,
  first,
  onClose,
}: {
  name: string
  has: boolean
  /** Whether it turns on signing in. */
  first: boolean
  onClose: () => void
}) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    setBusy(true)
    const refused = await savePassword(next, has ? current : undefined)
    setBusy(false)
    if (refused) return setError(refused)
    showToast({ text: has ? 'Password changed' : 'Password set' })
    onClose()
    void recheck()
    // The server has forgotten where to send reminders, with the devices it signed out.
    void ensurePush()
  }
  return (
    <Dialog
      title={has ? 'Change password' : 'Set password'}
      size="confirm"
      onClose={onClose}
      error={error}
      primary={{
        label: 'Save',
        onSubmit: () => void save(),
        pending: busy,
        disabled: [...next].length < MIN_PASSWORD || (has && !current),
      }}
    >
      {/* Tells a password manager whose password this is. */}
      <input type="text" autoComplete="username" value={name} readOnly hidden />
      {has && (
        <Field label="Current password">
          {({ id }) => (
            <input
              id={id}
              className="ui-input"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          )}
        </Field>
      )}
      <Field label={`New password, at least ${MIN_PASSWORD} characters`}>
        {({ id }) => (
          <input
            id={id}
            className="ui-input"
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        )}
      </Field>
      <p className="st-hint">
        {first
          ? 'Everyone then signs in, on every device. This one stays signed in.'
          : 'Your other devices are signed out.'}
      </p>
    </Dialog>
  )
}
