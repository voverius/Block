import { useMemo, useState } from 'react'
import { useContainers, useEntries, useItems } from '../app'
import { store } from '../data/store'
import { formatDuration } from '../lib/format'
import { descendantIds } from '../lib/tree'
import type { Item } from '../lib/types'
import { runningEntries } from '../lib/timer'
import { useNow } from '../app'
import { isClosed } from '../lib/status'

interface Props {
  selected: string | null
  onOpen: (id: string) => void
}

const fmt = (ms: number | null) =>
  ms === null ? '' : new Date(ms).toLocaleString('en-GB', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  })

export function ListView({ selected, onOpen }: Props) {
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const [showDone, setShowDone] = useState(false)
  const [name, setName] = useState('')
  const running = runningEntries(entries)
  const now = useNow(1000, running.length > 0)
  const container = containers.find((c) => c.id === selected)

  const tracked = useMemo(() => {
    const m = new Map<string, number>()
    for (const e of entries) {
      if (e.item_id && e.deleted_at === null) {
        m.set(e.item_id, (m.get(e.item_id) ?? 0) + ((e.end_at ?? now) - e.start_at))
      }
    }
    return m
  }, [entries, now])

  const scope = useMemo(
    () => (selected ? descendantIds(containers, selected).add(selected) : new Set<string>()),
    [containers, selected],
  )
  const rows = items.filter((i) => i.deleted_at === null && !i.archived && scope.has(i.container_id) &&
    (showDone || !isClosed(i.status)))
  const ids = new Set(rows.map((r) => r.id))
  const render = (parent: string | null, depth: number): Item[] =>
    rows.filter((r) => (parent === null ? !r.parent_item_id || !ids.has(r.parent_item_id)
      : r.parent_item_id === parent))
      .sort((a, b) => (a.start_at ?? Infinity) - (b.start_at ?? Infinity) || a.position - b.position)
      .flatMap((r) => [Object.assign({}, r, { depth }), ...render(r.id, depth + 1)]) as Item[]
  const flat = render(null, 0) as (Item & { depth: number })[]

  if (!container) return <p className="pad muted">Select a space, folder or list in the sidebar.</p>
  const runningIds = new Set(running.map((e) => e.item_id))

  return (
    <div className="list-view">
      <div className="cal-toolbar">
        <strong>{container.name}</strong>
        <span className="spacer" />
        <label className="muted check">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
          Show completed
        </label>
      </div>
      <form className="addline pad" onSubmit={(e) => {
        e.preventDefault()
        if (name.trim()) void store.createItem({ container_id: container.id, name: name.trim() })
          .then(() => setName(''))
      }}>
        <input aria-label="New task" placeholder="New task" value={name}
          onChange={(e) => setName(e.target.value)} />
        <button className="btn primary" type="submit">Add task</button>
      </form>
      <table className="list">
        <thead><tr><th>Done</th><th>Task</th><th>Start</th><th>Due</th><th>Tracked</th><th /></tr></thead>
        <tbody>
          {flat.map((i) => (
            <tr key={i.id}>
              <td><input type="checkbox" aria-label={`Complete ${i.name}`} checked={i.status === 'complete'}
                onChange={(e) => void store.setStatus(i.id, e.target.checked ? 'complete' : 'todo')} /></td>
              <td style={{ paddingLeft: 8 + i.depth * 18 }}>
                <button className="link" onClick={() => onOpen(i.id)}>{i.name}</button>
              </td>
              <td className="muted">{fmt(i.start_at)}</td>
              <td className="muted">{fmt(i.due_at)}</td>
              <td className="num">{tracked.has(i.id) ? formatDuration(tracked.get(i.id)!) : ''}</td>
              <td>
                <button className="btn icon" aria-label={runningIds.has(i.id) ? 'Stop timer' : `Start timer on ${i.name}`}
                  onClick={() => void (runningIds.has(i.id) ? store.stopTimer() : store.startTimer(i.id))}>
                  {runningIds.has(i.id) ? '■' : '▶'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!flat.length && <p className="pad muted">No tasks here.</p>}
    </div>
  )
}
