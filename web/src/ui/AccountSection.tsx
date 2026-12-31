import { useRef, type FocusEvent } from 'react'
import { useAccount } from '../app'
import { saveMe } from '../data/session'
import { atGoogleAddress } from '../lib/account'
import { PictureButton } from './PictureButton'
import { Card } from './SettingsParts'
import { SignInRows } from './SignInRows'
import { Swatches } from './Swatches'
import { showToast } from './controls'

/** Changes the name or colour of whoever uses this page; false when it did not happen. */
async function save(change: Parameters<typeof saveMe>[0]): Promise<boolean> {
  const refused = await saveMe(change)
  if (refused) showToast({ text: refused, tone: 'error' })
  return !refused
}

/** Settings › Account: the picture, name and colour of who is using Block, and how they sign in. */
export function AccountSection() {
  const account = useAccount()
  const { person } = account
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
  return (
    <>
      <Card>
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
      </Card>
      <SignInRows account={account} onNameless={nameFirst} />
    </>
  )
}
