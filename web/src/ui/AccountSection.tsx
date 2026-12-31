import { useRef, useState, type FocusEvent } from 'react'
import { leaveAccount, useAccount } from '../app'
import { saveMe } from '../data/session'
import { atGoogleAddress, canChoose } from '../lib/account'
import { GarminRows } from './GarminRows'
import { PictureButton } from './PictureButton'
import { SignInRows } from './SignInRows'
import { Swatches } from './Swatches'
import { Button, showToast } from './controls'

/** Changes the name or colour of whoever uses this page; false when it did not happen. */
async function save(change: Parameters<typeof saveMe>[0]): Promise<boolean> {
  const refused = await saveMe(change)
  if (refused) showToast({ text: refused, tone: 'error' })
  return !refused
}

/**
 * Settings › Account: the picture, name and colour of who is using Block, the switch where several
 * people can, and the sign-in when this browser is signed in.
 */
export function AccountSection({ onSwitch }: { onSwitch: () => void }) {
  const account = useAccount()
  const { person, signedIn } = account
  const [busy, setBusy] = useState(false)
  const name = person?.name ?? ''
  const field = useRef<HTMLInputElement>(null)
  const rename = async (e: FocusEvent<HTMLInputElement>) => {
    const input = e.target
    const next = input.value.trim()
    if (!next || next === name || !(await save({ name: next }))) input.value = name
  }
  const nameFirst = () => {
    showToast({ text: 'Add your name first' })
    field.current?.focus()
  }
  const leave = async () => {
    setBusy(true)
    await leaveAccount()
    setBusy(false)
  }
  return (
    <section className="st-sec" id="settings-account" aria-labelledby="st-account">
      <h2 id="st-account">Account</h2>
      <div className="st-row st-me">
        <div className="st-label">
          <span aria-hidden>Name</span>
        </div>
        <div className="st-ctl">
          <PictureButton
            person={person}
            google={!!account.email && atGoogleAddress(account)}
            onNameless={nameFirst}
          />
          <input
            key={name}
            ref={field}
            className="ui-input"
            aria-label="Name"
            placeholder="Your name"
            autoComplete="off"
            maxLength={40}
            defaultValue={name}
            onBlur={(e) => void rename(e)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        </div>
      </div>
      {person && (
        <div className="st-row stack">
          <div className="st-label">
            <span>Colour</span>
          </div>
          <div className="st-ctl">
            <Swatches
              label="Colour"
              value={person.color}
              onPick={(color) => color !== person.color && void save({ color })}
            />
          </div>
        </div>
      )}
      {canChoose(account) && (
        <div className="st-row">
          <div className="st-label">
            <span>Using as {name}</span>
            <span className="st-sub">Unsent changes stay in your own copy on this device.</span>
          </div>
          <div className="st-ctl">
            <Button onClick={onSwitch}>Switch</Button>
          </div>
        </div>
      )}
      <SignInRows account={account} onNameless={nameFirst} />
      <GarminRows />
      {signedIn && (
        <>
          <p className="st-hint">
            Changes not sent yet stay on this device until you sign in here again.
          </p>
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
