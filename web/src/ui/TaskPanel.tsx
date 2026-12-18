import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { store } from '../data/store'
import { useContainers, useNow } from '../app'
import { formatClock, formatDuration, fromLocalInput, toLocalInput } from '../lib/format'
import { containerPath } from '../lib/tree'
import { relevantDefs } from '../lib/fields'
import { remainingLabel } from '../lib/timer'
import type { ChecklistItem, Item, Status } from '../lib/types'
import { Draft } from './Draft'
import { Modal } from './Modal'
import { FieldEditor } from './FieldEditor'

const STATUSES: [Status, string][] = [
  ['todo', 'TO DO'], ['in_progress', 'IN PROGRESS'], ['complete', 'COMPLETE'],
]
const live = <T extends { deleted_at: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deleted_at === null)

interface Props {
  itemId: string
  onClose: () => void
  onOpen: (id: string) => void
}

export function TaskPanel({ itemId, onClose, onOpen }: Props) {
  const containers = live(useContainers())
  const data = useLiveQuery(async () => {
    const item = await db.items.get(itemId)
    if (!item) return null
    const all = live(await db.items.toArray())
    const [entries, links, tags, lists, listItems, defs, values, comments, atts] = await Promise.all([
      db.time_entries.where('item_id').equals(itemId).toArray(),
      db.item_tags.where('item_id').equals(itemId).toArray(),
      db.tags.toArray(),
      db.checklists.where('item_id').equals(itemId).toArray(),
      db.checklist_items.toArray(),
      db.field_defs.toArray(),
      db.field_values.where('item_id').equals(itemId).toArray(),
      db.comments.where('item_id').equals(itemId).toArray(),
      db.attachments.where('item_id').equals(itemId).toArray(),
    ])
    const siblings = await db.items.where('container_id').equals(item.container_id).primaryKeys()
    const used = await db.field_values.where('item_id').anyOf(siblings).toArray()
    const usedInList = new Set(used.filter((v) => v.deleted_at === null).map((v) => v.field_def_id))
    return { item, all, entries, links, tags, lists, listItems, defs, values, comments, atts, usedInList }
  }, [itemId])
  const running = useLiveQuery(
    async () => (await db.time_entries.toArray()).filter((e) => e.end_at === null &&
      e.deleted_at === null), [], [])
  const now = useNow(1000, running.length > 0)

  if (data === undefined) return null
  if (data === null) {
    return (
      <Modal title="Task" onClose={onClose}>
        <p className="pad">This task no longer exists.</p>
      </Modal>
    )
  }
  const { item, all, entries, links, tags, lists, listItems, defs, values, comments, atts, usedInList } = data
  const path = containerPath(containers, item.container_id)
    .map((id) => containers.find((c) => c.id === id)?.name ?? '?')
  const isRunning = running.some((e) => e.item_id === item.id)
  const update = (patch: Partial<Item>) => store.update('items', item.id, patch)
  const subtasks = all.filter((i) => i.parent_item_id === item.id)
  const blocked = new Set([item.id])
  for (let grew = true; grew;) {
    grew = false
    for (const i of all) {
      if (i.parent_item_id && blocked.has(i.parent_item_id) && !blocked.has(i.id)) {
        blocked.add(i.id)
        grew = true
      }
    }
  }
  const parent = all.find((i) => i.id === item.parent_item_id)
  const scope = new Set([item.container_id, ...containerPath(containers, item.container_id)])
  const ownValues = new Set(live(values).map((v) => v.field_def_id))
  const myDefs = relevantDefs(live(defs), scope, ownValues, usedInList)
  const tagById = new Map(tags.map((t) => [t.id, t]))
  const itemTags = live(links).map((l) => tagById.get(l.tag_id)).filter((t) => t && !t.deleted_at)
  const left = remainingLabel(item, now)

  return (
    <Modal title={item.name} onClose={onClose} wide>
      <div className="panel">
        <header className="panel-head">
          <span className="crumbs">{path.join(' / ')}</span>
          <span className="spacer" />
          <button className={`btn${isRunning ? ' danger' : ' primary'}`}
            onClick={() => void (isRunning ? store.stopTimer() : store.startTimer(item.id))}>
            {isRunning ? '■ Stop timer' : '▶ Start timer'}
          </button>
          <button className="btn icon" aria-label="Close" onClick={onClose}>✕</button>
        </header>

        {parent && (
          <button className="link small" onClick={() => onOpen(parent.id)}>
            Subtask of {parent.name}
          </button>
        )}
        <Draft className="title-input" label="Name" value={item.name}
          onCommit={(v) => v.trim() && void update({ name: v.trim() })} />

        <div className="props">
          <label>Status
            <select value={item.status}
              onChange={(e) => void store.setStatus(item.id, e.target.value as Status)}>
              {STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label>Container
            <select value={item.container_id}
              onChange={(e) => void update({ container_id: e.target.value })}>
              {containers.map((c) => (
                <option key={c.id} value={c.id}>
                  {containerPath(containers, c.id)
                    .map((id) => containers.find((x) => x.id === id)?.name).join(' / ')}
                </option>
              ))}
            </select>
          </label>
          <label>Parent task
            <select value={item.parent_item_id ?? ''}
              onChange={(e) => void update({ parent_item_id: e.target.value || null })}>
              <option value="">None</option>
              {all.filter((i) => i.container_id === item.container_id && !blocked.has(i.id))
                .map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
          </label>
          <label>Start
            <Draft type="datetime-local" label="Start" value={toLocalInput(item.start_at)}
              onCommit={(v) => void update({ start_at: fromLocalInput(v) })} />
          </label>
          <label>Due
            <Draft type="datetime-local" label="Due" value={toLocalInput(item.due_at)}
              onCommit={(v) => void update({ due_at: fromLocalInput(v) })} />
          </label>
          {left && <div className={`left${left.endsWith("over") ? " over" : ""}`}>{left}</div>}
        </div>

        <h3>Description</h3>
        <Draft multiline label="Description (markdown)" className="desc" placeholder="Markdown"
          value={item.description_md ?? item.description ?? ''}
          onCommit={(v) => void update({ description_md: v })} />

        <h3>Tags</h3>
        <div className="chips">
          {itemTags.map((t) => t && (
            <span key={t.id} className="chip">{t.name}
              <button className="icon-btn" aria-label={`Remove tag ${t.name}`}
                onClick={() => void store.removeTag(item.id, t.id)}>×</button>
            </span>
          ))}
          <TagAdd itemId={item.id} names={live(tags).map((t) => t.name)} />
        </div>

        {myDefs.length > 0 && (
          <>
            <h3>Fields</h3>
            <div className="props">
              {myDefs.map((d) => (
                <FieldEditor key={d.id} def={d}
                  value={values.find((v) => v.field_def_id === d.id && v.deleted_at === null)?.value}
                  onChange={(v) => void store.setFieldValue(item.id, d.id, v)} />
              ))}
            </div>
          </>
        )}

        <h3>Checklists</h3>
        {live(lists).sort((a, b) => a.position - b.position).map((l) => (
          <Checklist key={l.id} id={l.id} name={l.name}
            items={live(listItems).filter((i) => i.checklist_id === l.id)} />
        ))}
        <AddLine label="New checklist" button="Add checklist"
          onAdd={(n) => store.createChecklist(item.id, n)} />

        <h3>Subtasks</h3>
        <ul className="plain">
          {subtasks.map((s) => (
            <li key={s.id} className="subtask">
              <input type="checkbox" aria-label={`Complete ${s.name}`} checked={s.status === 'complete'}
                onChange={(e) => void store.setStatus(s.id, e.target.checked ? 'complete' : 'todo')} />
              <button className="link grow" onClick={() => onOpen(s.id)}>{s.name}</button>
              <button className="btn icon" aria-label={`Start timer on ${s.name}`}
                onClick={() => void store.startTimer(s.id)}>▶</button>
            </li>
          ))}
        </ul>
        <AddLine label="New subtask" button="Add subtask"
          onAdd={async (n) => { await store.createItem({
            container_id: item.container_id, parent_item_id: item.id, name: n }) }} />

        <h3>Time entries</h3>
        <Entries itemId={item.id} entries={live(entries)} now={now} />

        {(live(comments).length > 0 || live(atts).length > 0) && <h3>History (read-only)</h3>}
        {live(comments).sort((a, b) => a.created_at - b.created_at).map((c) => (
          <div key={c.id} className="comment">
            <span className="muted small">
              {c.author ?? 'Unknown'} · {new Date(c.created_at).toLocaleString('en-GB')}
            </span>
            <p>{c.text}</p>
          </div>
        ))}
        {live(atts).length > 0 && (
          <ul className="plain">
            {live(atts).map((a) => (
              <li key={a.id}>
                {a.url ? <a href={a.url} target="_blank" rel="noreferrer">{a.title ?? a.url}</a>
                  : (a.title ?? 'Attachment')}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}

function AddLine({ label, button, onAdd }: {
  label: string; button: string; onAdd: (name: string) => Promise<unknown>
}) {
  const [v, setV] = useState('')
  return (
    <form className="addline" onSubmit={(e) => {
      e.preventDefault()
      if (v.trim()) void onAdd(v.trim()).then(() => setV(''))
    }}>
      <input aria-label={label} placeholder={label} value={v} onChange={(e) => setV(e.target.value)} />
      <button className="btn" type="submit">{button}</button>
    </form>
  )
}

function TagAdd({ itemId, names }: { itemId: string; names: string[] }) {
  const [v, setV] = useState('')
  return (
    <form onSubmit={(e) => { e.preventDefault(); void store.addTag(itemId, v).then(() => setV('')) }}>
      <input aria-label="Add tag" placeholder="+ tag" list="all-tags" value={v}
        onChange={(e) => setV(e.target.value)} />
      <datalist id="all-tags">{names.map((n) => <option key={n} value={n} />)}</datalist>
    </form>
  )
}

function Checklist({ id, name, items }: { id: string; name: string; items: ChecklistItem[] }) {
  const [adding, setAdding] = useState<string | null>(null)
  const render = (parent: string | null, depth: number) =>
    items.filter((i) => i.parent_id === parent).sort((a, b) => a.position - b.position).map((i) => (
      <li key={i.id}>
        <div className="cl-row" style={{ paddingLeft: depth * 18 }}>
          <input type="checkbox" aria-label={`Done: ${i.name}`} checked={!!i.resolved}
            onChange={(e) => void store.update('checklist_items', i.id, { resolved: e.target.checked ? 1 : 0 })} />
          <Draft label={`Checklist item ${i.name}`} className="grow plain-input" value={i.name}
            onCommit={(v) => v.trim() && void store.update('checklist_items', i.id, { name: v.trim() })} />
          <button className="icon-btn" aria-label={`Add sub-item under ${i.name}`}
            onClick={() => setAdding(i.id)}>+</button>
          <button className="icon-btn" aria-label={`Delete ${i.name}`}
            onClick={() => void store.remove('checklist_items', i.id)}>×</button>
        </div>
        {adding === i.id && (
          <div style={{ paddingLeft: (depth + 1) * 18 }}>
            <AddLine label="Sub-item" button="Add" onAdd={async (n) => {
              await store.createChecklistItem(id, n, i.id)
              setAdding(null)
            }} />
          </div>
        )}
        <ul className="plain">{render(i.id, depth + 1)}</ul>
      </li>
    ))
  const done = items.filter((i) => i.resolved).length
  return (
    <section className="checklist">
      <div className="cl-head">
        <strong>{name}</strong>
        <span className="muted small">{done}/{items.length}</span>
        <span className="spacer" />
        <button className="icon-btn" aria-label={`Delete checklist ${name}`}
          onClick={() => void store.remove('checklists', id)}>×</button>
      </div>
      <ul className="plain">{render(null, 0)}</ul>
      <AddLine label="New item" button="Add item" onAdd={(n) => store.createChecklistItem(id, n, null)} />
    </section>
  )
}

function Entries({ itemId, entries, now }: {
  itemId: string; entries: import('../lib/types').TimeEntry[]; now: number
}) {
  const [start, setStart] = useState(() => toLocalInput(Date.now() - 3_600_000))
  const [end, setEnd] = useState(() => toLocalInput(Date.now()))
  const s = fromLocalInput(start)
  const e = fromLocalInput(end)
  const valid = s !== null && e !== null && e > s
  const total = entries.reduce((a, x) => a + ((x.end_at ?? now) - x.start_at), 0)
  return (
    <div>
      <p className="muted small">Total tracked {formatDuration(total)}</p>
      <table className="entries">
        <tbody>
          {entries.sort((a, b) => b.start_at - a.start_at).map((x) => (
            <tr key={x.id}>
              <td><Draft type="datetime-local" label="Entry start" value={toLocalInput(x.start_at)}
                onCommit={(v) => { const t = fromLocalInput(v); if (t !== null) void store.editEntry(x.id, t, x.end_at) }} /></td>
              <td>{x.end_at === null ? <em className="running">running {formatClock(now - x.start_at)}</em> : (
                <Draft type="datetime-local" label="Entry end" value={toLocalInput(x.end_at)}
                  onCommit={(v) => { const t = fromLocalInput(v); if (t !== null && t > x.start_at) void store.editEntry(x.id, x.start_at, t) }} />
              )}</td>
              <td className="num">{formatDuration((x.end_at ?? now) - x.start_at)}</td>
              <td><button className="icon-btn" aria-label="Delete time entry"
                onClick={() => void store.remove('time_entries', x.id)}>×</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <form className="addline" onSubmit={(ev) => {
        ev.preventDefault()
        if (valid) void store.addManualEntry(itemId, s, e)
      }}>
        <input type="datetime-local" aria-label="New entry start" value={start}
          onChange={(ev) => setStart(ev.target.value)} />
        <input type="datetime-local" aria-label="New entry end" value={end}
          onChange={(ev) => setEnd(ev.target.value)} />
        <button className="btn" type="submit" disabled={!valid}>Add time</button>
      </form>
    </div>
  )
}
