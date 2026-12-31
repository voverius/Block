import { useState } from 'react'
import { garmin } from '../app'
import { useGarminAccount, type GarminAccount } from '../data/garmin'
import { useSettings } from '../data/settings'
import { router } from '../lib/route'
import { dateTimeText, type Settings } from '../lib/settings'
import { Button, Dialog, Field, showToast } from './controls'

const KEY_PAGE = 'https://connect.garmin.com/app/settings/personalApiToken'

/** One line on how the account stands. */
export function garminState(
  account: GarminAccount | null,
  s: Pick<Settings, 'dateFormat' | 'timeFormat'>,
): string {
  if (!account) return 'Needs a connection'
  if (!account.connected) return 'Not connected'
  if (account.syncing) return 'Fetching from Garmin'
  const last = account.synced_at ? `Last synced ${dateTimeText(account.synced_at, s)}` : ''
  if (account.error === 'refused') return 'The key has expired or was replaced. Add a new one.'
  if (account.error) return ['Garmin gave no answer, tried again every hour', last].join('. ')
  return last || 'Connected'
}

/** The Garmin account of whoever uses this page: rows of Settings › Account. */
export function GarminRows() {
  const account = useGarminAccount(garmin)
  const settings = useSettings()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const run = async (change: () => Promise<string | null>) => {
    setBusy(true)
    const refused = await change()
    setBusy(false)
    if (refused) showToast({ text: refused, tone: 'error' })
  }
  const refusedKey = account?.error === 'refused'
  return (
    <>
      <div className={account?.connected ? 'st-row stack' : 'st-row'}>
        <div className="st-label">
          <span>Garmin</span>
          <span className="st-sub" role="status">
            {garminState(account, settings)}
          </span>
        </div>
        <div className="st-ctl">
          {account?.connected && !refusedKey && (
            <Button
              pending={busy || account.syncing}
              onClick={() => void run(() => garmin.syncNow())}
            >
              Sync now
            </Button>
          )}
          {account && (
            <Button onClick={() => setAsking(true)}>
              {account.connected ? 'Replace key' : 'Connect'}
            </Button>
          )}
          {account?.connected && (
            <Button pending={busy} onClick={() => void run(() => garmin.disconnect())}>
              Disconnect
            </Button>
          )}
        </div>
      </div>
      {asking && <KeyDialog onClose={() => setAsking(false)} />}
    </>
  )
}

function KeyDialog({ onClose }: { onClose: () => void }) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    setBusy(true)
    const refused = await garmin.connect(key)
    setBusy(false)
    if (refused) return setError(refused)
    showToast({ text: 'Garmin connected' })
    onClose()
  }
  return (
    <Dialog
      title="Connect Garmin"
      size="confirm"
      onClose={onClose}
      error={error}
      primary={{
        label: 'Connect',
        onSubmit: () => void save(),
        pending: busy,
        disabled: !key.trim(),
      }}
    >
      <p className="st-hint">
        Create the key in{' '}
        <a href={KEY_PAGE} target="_blank" rel="noreferrer noopener">
          your Garmin Connect settings
        </a>{' '}
        and paste it here. It lasts a year at most, and a new one replaces the old one everywhere.
      </p>
      <Field label="Garmin key">
        {({ id }) => (
          <input
            id={id}
            className="ui-input"
            type="password"
            autoComplete="off"
            data-1p-ignore
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        )}
      </Field>
    </Dialog>
  )
}

/** Sports and Food say it when Garmin has stopped for good, as their figures then stand still. */
export function GarminNotice() {
  const account = useGarminAccount(garmin)
  if (account?.error !== 'refused') return null
  return (
    <p className="sp-notice" role="status">
      Garmin stopped: its key has expired.
      <Button onClick={() => router.go({ dest: 'settings', settingsAt: 'account' })}>
        Add a new key
      </Button>
    </p>
  )
}
