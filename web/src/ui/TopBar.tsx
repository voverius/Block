import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { store } from '../data/store'
import { useNow, useSyncStatus } from '../app'
import { formatClock } from '../lib/format'
import { remainingLabel } from '../lib/timer'

export function TimerPill({ onOpen }: { onOpen: (id: string) => void }) {
  const run = useLiveQuery(async () => {
    const e = (await db.time_entries.toArray()).find((x) => x.end_at === null && x.deleted_at === null)
    return e ? { entry: e, item: e.item_id ? await db.items.get(e.item_id) : undefined } : null
  }, [], null)
  const now = useNow(1000, run !== null)
  if (!run) return <div className="timer idle" aria-label="No timer running">No timer</div>
  const left = run.item ? remainingLabel(run.item, now) : null
  return (
    <div className="timer" role="status">
      <button className="link name" onClick={() => run.item && onOpen(run.item.id)}>
        {run.item?.name ?? 'Timer'}
      </button>
      <span className="elapsed">{formatClock(now - run.entry.start_at)}</span>
      {left && <span className={`left${left.endsWith("over") ? " over" : ""}`}>{left}</span>}
      <button className="stop" aria-label="Stop timer" onClick={() => void store.stopTimer()}>■</button>
    </div>
  )
}

export function SyncIndicator() {
  const s = useSyncStatus()
  const text = s.state === 'offline' ? 'Offline' : s.state === 'error' ? 'Sync error'
    : s.pending > 0 ? `Pending ${s.pending}` : s.state === 'syncing' ? 'Syncing…' : 'Synced'
  const kind = s.state === 'offline' || s.state === 'error' ? 'bad' : s.pending > 0 ? 'wait' : 'ok'
  return <span className={`sync ${kind}`} title={s.error ?? ''} role="status">● {text}</span>
}
