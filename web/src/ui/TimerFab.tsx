import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { ReminderHost } from './ReminderDialog'
import { TrackTimePanel } from './TrackTimePanel'
import { useNow, useSyncStatus } from '../app'
import { formatClock } from '../lib/format'
import { nextTuck } from '../lib/timer'
import { syncAlert } from '../lib/syncAlert'
import { CloudAlert, CloudOff, RefreshCw, Square, Timer } from './icons'

/** Opens the Track Time panel from anywhere (menus, shortcuts). */
export const openTrackTime = () => window.dispatchEvent(new Event('block:track-time'))

function useScrollTuck(): boolean {
  const [tucked, setTucked] = useState(false)
  useEffect(() => {
    const last = new WeakMap<EventTarget, number>()
    let idle = 0
    const on = (e: Event) => {
      const el = e.target as HTMLElement | Document
      const top = el instanceof Document ? el.documentElement.scrollTop : el.scrollTop
      const dy = top - (last.get(el) ?? top)
      last.set(el, top)
      setTucked((t) => nextTuck(t, dy))
      window.clearTimeout(idle)
      idle = window.setTimeout(() => setTucked(false), 1200)
    }
    document.addEventListener('scroll', on, { capture: true, passive: true })
    return () => {
      document.removeEventListener('scroll', on, { capture: true })
      window.clearTimeout(idle)
    }
  }, [])
  return tucked
}

/** Floating timer button: the Track Time icon, or the elapsed time while a timer runs. */
export function TimerFab({
  onOpen,
  mobile = false,
}: {
  onOpen: (id: string) => void
  mobile?: boolean
}) {
  const [panel, setPanel] = useState(false)
  const run = useLiveQuery(
    async () => {
      const e = (await db.time_entries.toArray()).find(
        (x) => x.end_at === null && x.deleted_at === null,
      )
      return e ? { entry: e, item: e.item_id ? await db.items.get(e.item_id) : undefined } : null
    },
    [],
    null,
  )
  const now = useNow(1000, run !== null)
  const tuck = useScrollTuck()
  useEffect(() => {
    const open = () => setPanel(true)
    window.addEventListener('block:track-time', open)
    return () => window.removeEventListener('block:track-time', open)
  }, [])
  const elapsed = run ? formatClock(now - run.entry.start_at) : null
  useEffect(() => {
    document.title = run && elapsed ? `${elapsed} ${run.item?.name ?? 'Timer'}` : 'Block'
    return () => {
      document.title = 'Block'
    }
  }, [run, elapsed])
  if (mobile) {
    // Phone: the timer is the centre button of the bottom bar, not a floating button.
    return (
      <div className={`bn-timer${run ? ' running' : ''}`}>
        <button
          className="bn-btn"
          aria-label={run ? `Timer running ${elapsed}. Open Track Time` : 'Track Time'}
          aria-expanded={panel}
          onClick={() => setPanel(!panel)}
        >
          <Timer size={20} />
          <span className="bn-time">{run ? elapsed : 'Timer'}</span>
        </button>
        {run && (
          <button
            className="bn-stop"
            aria-label="Stop timer"
            onClick={() => void tracking.stopTimer()}
          >
            <Square size={9} fill="currentColor" />
          </button>
        )}
        {panel && <TrackTimePanel onClose={() => setPanel(false)} />}
        <ReminderHost />
      </div>
    )
  }
  return (
    <span className={`timer-anchor${tuck && !panel ? ' tucked' : ''}`}>
      {run && (
        <span className="fab-meta">
          <button
            className="fab-name"
            title="Open the timed task"
            onClick={() => (run.item ? onOpen(run.item.id) : setPanel(true))}
          >
            {run.item?.name ?? 'Timer'}
          </button>
        </span>
      )}
      {/* Before the button: beside it on touch, over its corner with a mouse. */}
      {run && (
        <button
          className="fab-stop"
          aria-label="Stop timer"
          title="Stop timer"
          onClick={() => void tracking.stopTimer()}
        >
          <Square size={9} fill="currentColor" />
        </button>
      )}
      <button
        className={`timer-fab${run ? ' running' : ''}`}
        aria-label={run ? `Timer running ${elapsed}. Open Track Time` : 'Track Time'}
        title={run ? 'Open Track Time' : 'Track Time'}
        aria-expanded={panel}
        onClick={() => setPanel(!panel)}
      >
        {run ? <span className="fab-time">{elapsed}</span> : <Timer size={22} />}
      </button>
      {panel && <TrackTimePanel onClose={() => setPanel(false)} />}
      <ReminderHost />
    </span>
  )
}

/** A small labelled state, shown only when there is something to act on. Opens Sync settings. */
export function SyncIndicator({ onClick }: { onClick?: () => void }) {
  const s = useSyncStatus()
  const alert = syncAlert(s)
  if (!alert) return null
  const Icon = s.state === 'offline' ? CloudOff : alert.kind === 'bad' ? CloudAlert : RefreshCw
  return (
    <button
      className={`sync ${alert.kind}`}
      title={s.error ? `${alert.text}: ${s.error}` : alert.text}
      aria-label={`${alert.text}. Open sync settings`}
      onClick={onClick}
    >
      <Icon size={16} />
      <span className="sync-text">{alert.text}</span>
    </button>
  )
}
