import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { ReminderHost } from './ReminderDialog'
import { TrackTimePanel } from './TrackTimePanel'
import { useNow, useSyncStatus } from '../app'
import { formatClock } from '../lib/format'
import { remainingLabel } from '../lib/timer'
import { CloudAlert, CloudCheck, CloudOff, RefreshCw, Square, Timer } from './icons'

/** Opens the Track Time panel from anywhere (menus, shortcuts). */
export const openTrackTime = () => window.dispatchEvent(new Event('block:track-time'))

/** Floating timer button: the Track Time icon, or the elapsed time while a timer runs. */
export function TimerFab({ onOpen }: { onOpen: (id: string) => void }) {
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
  const left = run?.item ? remainingLabel(run.item, now) : null
  return (
    <span className="timer-anchor">
      {run && (
        <span className="fab-meta">
          <button
            className="fab-name"
            title="Open the timed task"
            onClick={() => (run.item ? onOpen(run.item.id) : setPanel(true))}
          >
            {run.item?.name ?? 'Timer'}
          </button>
          {left && <span className={`tc-left${left.endsWith('over') ? ' over' : ''}`}>{left}</span>}
        </span>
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
      {panel && <TrackTimePanel onClose={() => setPanel(false)} />}
      <ReminderHost />
    </span>
  )
}

export function SyncIndicator({
  onClick,
  showText = false,
}: {
  onClick?: () => void
  showText?: boolean
}) {
  const s = useSyncStatus()
  const text =
    s.state === 'offline'
      ? 'Offline'
      : s.state === 'error'
        ? 'Sync error'
        : s.pending > 0
          ? `Pending ${s.pending}`
          : s.state === 'syncing'
            ? 'Syncing…'
            : 'Synced'
  const kind = s.state === 'offline' || s.state === 'error' ? 'bad' : s.pending > 0 ? 'wait' : 'ok'
  const Icon =
    s.state === 'offline'
      ? CloudOff
      : kind === 'bad'
        ? CloudAlert
        : s.state === 'syncing' || s.pending > 0
          ? RefreshCw
          : CloudCheck
  return (
    <button
      className={`sync ${kind}`}
      title={s.error ? `${text}: ${s.error}` : text}
      aria-label={`${text}. Open sync settings`}
      onClick={onClick}
    >
      <Icon size={16} />
      {showText && kind !== 'ok' && <span className="sync-text">{text}</span>}
    </button>
  )
}
