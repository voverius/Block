import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { ReminderHost } from './ReminderDialog'
import { TrackTimePanel } from './TrackTimePanel'
import { useNow, useSyncStatus } from '../app'
import { formatClock } from '../lib/format'
import { remainingLabel } from '../lib/timer'

/** Opens the Track Time panel from anywhere (menus, shortcuts). */
export const openTrackTime = () => window.dispatchEvent(new Event('block:track-time'))

export function TimerPill({ onOpen }: { onOpen: (id: string) => void }) {
  const [panel, setPanel] = useState(false)
  const run = useLiveQuery(async () => {
    const e = (await db.time_entries.toArray()).find((x) => x.end_at === null && x.deleted_at === null)
    return e ? { entry: e, item: e.item_id ? await db.items.get(e.item_id) : undefined } : null
  }, [], null)
  const now = useNow(1000, run !== null)
  useEffect(() => {
    const open = () => setPanel(true)
    window.addEventListener('block:track-time', open)
    return () => window.removeEventListener('block:track-time', open)
  }, [])
  const elapsed = run ? formatClock(now - run.entry.start_at) : null
  useEffect(() => {
    document.title = run && elapsed ? `${elapsed} ${run.item?.name ?? 'Timer'}` : 'Block'
    return () => { document.title = 'Block' }
  }, [run, elapsed])
  const left = run?.item ? remainingLabel(run.item, now) : null
  return (
    <>
      {run ? (
        <div className="timer" role="status">
          <button className="link name" onClick={() => run.item ? onOpen(run.item.id) : setPanel(true)}>
            {run.item?.name ?? 'Timer'}
          </button>
          <button className="link elapsed" aria-label="Open Track Time" onClick={() => setPanel(true)}>
            {elapsed}
          </button>
          {left && <span className={`left${left.endsWith("over") ? " over" : ""}`}>{left}</span>}
          <button className="stop" aria-label="Stop timer" onClick={() => void tracking.stopTimer()}>■</button>
        </div>
      ) : (
        <div className="timer idle" aria-label="No timer running">
          <button className="link elapsed muted" aria-label="Open Track Time" onClick={() => setPanel(true)}>
            0:00:00
          </button>
          <button className="play" aria-label="Start timer" title="Start timer"
            onClick={() => void tracking.startTimer(null)}>▶</button>
        </div>
      )}
      {panel && <TrackTimePanel onClose={() => setPanel(false)} />}
      <ReminderHost />
    </>
  )
}

export function SyncIndicator() {
  const s = useSyncStatus()
  const text = s.state === 'offline' ? 'Offline' : s.state === 'error' ? 'Sync error'
    : s.pending > 0 ? `Pending ${s.pending}` : s.state === 'syncing' ? 'Syncing…' : 'Synced'
  const kind = s.state === 'offline' || s.state === 'error' ? 'bad' : s.pending > 0 ? 'wait' : 'ok'
  return <span className={`sync ${kind}`} title={s.error ?? ''} role="status">● {text}</span>
}
