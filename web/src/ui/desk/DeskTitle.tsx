import { useState } from 'react'
import { useNow } from '../../app'
import { desk } from '../../data/desk'
import { useDesk } from '../../data/useDesk'
import { useSettings } from '../../data/settings'
import { clockText, dateTimeText, type Settings } from '../../lib/settings'
import { pushSupported } from '../../lib/push'
import { enableNotifications } from '../../lib/useReminders'
import { Bell, LampDesk, RefreshCw } from '../icons'

/** The desk's own logo in the colour of the text around it, else a lamp. */
export function DeskIcon({ size = 18 }: { size?: number }) {
  const { logo } = useDesk().brand
  if (!logo || !/^data:image\/png;base64,[\w+/=]+$/.test(logo)) return <LampDesk size={size} />
  const maskImage = `url(${logo})`
  // Drawn finer than Block's icons, so a small one needs more room.
  const side = size < 24 ? size + 6 : size
  return (
    <span
      className="dk-logo"
      style={{ width: side, height: side, maskImage, WebkitMaskImage: maskImage }}
      aria-hidden
    />
  )
}

export const useDeskName = () => useDesk().brand.name || 'Desk'

/** When the shown state was true: a clock time, with the date once that is a day back. */
export const since = (at: number, now: number, s: Settings) =>
  now - at < 12 * 3600e3 ? clockText(at, s.timeFormat) : dateTimeText(at, s)

/** Logo, name and whether the page is live: in the header, or on top of the page on phones. */
export function DeskTitle() {
  const { at, stale } = useDesk()
  const now = useNow(20_000)
  const settings = useSettings()
  const [reads, setReads] = useState(0)
  const name = useDeskName()
  const [allowed, setAllowed] = useState<NotificationPermission | 'unsupported'>(() =>
    pushSupported() && 'Notification' in window ? Notification.permission : 'unsupported',
  )
  return (
    <div className="dk-title">
      <h1 className="ah-name">
        <DeskIcon size={30} />
        {name}
      </h1>
      {allowed === 'default' && (
        <button
          type="button"
          className="dk-live dk-notify"
          aria-label="Notify me"
          title="Notify me when a question waits"
          onClick={() => void enableNotifications().then(setAllowed)}
        >
          <Bell size={14} aria-hidden />
          <span>Notify me</span>
        </button>
      )}
      {at && (
        <button
          type="button"
          className={`dk-live${stale ? ' old' : ''}`}
          title="Read again now"
          onClick={() => {
            setReads(reads + 1)
            void desk.poll()
          }}
        >
          <RefreshCw key={reads} className={reads ? 'turn' : ''} size={14} aria-hidden />
          {stale ? `From ${since(at, now, settings)}` : 'Live'}
        </button>
      )}
    </div>
  )
}
