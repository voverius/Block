import { Suspense, lazy, useEffect, useMemo, useState, type ComponentType } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { store } from '../data/store'
import { useContainers, useNow } from '../app'
import { formatClock, formatDuration, fromLocalInput, toLocalInput } from '../lib/format'
import { containerPath } from '../lib/tree'
import { relevantDefs } from '../lib/fields'
import { formatEstimate, parseEstimate } from '../lib/estimate'
import { renderMarkdown } from '../lib/markdown'
import { isClosed } from '../lib/status'
import { toggleTaskTimer } from '../lib/timerShortcuts'
import { remainingLabel, trackedMs } from '../lib/timer'
import type { Item, TimeEntry } from '../lib/types'
import { Checklist } from './Checklist'
import { AddLine } from './AddLine'
import { DatePicker } from './DatePicker'
import { Draft } from './Draft'
import { FieldEditor } from './FieldEditor'
import { FieldManager } from './FieldManager'
import { Modal } from './Modal'
import { StatusPicker } from './StatusPicker'
import { Subtasks } from './Subtasks'
import { TagPicker, tagStyle } from './TagPicker'

// Optional components owned by other areas: rendered only when their file exists.
const named = <P,>(mods: Record<string, () => Promise<Record<string, unknown>>>, key: string) => {
  const load = Object.values(mods)[0]
  return load
    ? lazy(() => load().then((m) => ({ default: m[key] as ComponentType<P> })))
    : null
}
const RecurrenceEditor = named<{ itemId: string }>(
  import.meta.glob('./RecurrenceEditor.tsx') as Record<string, () => Promise<Record<string, unknown>>>,
  'RecurrenceEditor')
const TimeEntries = named<{ itemId: string }>(
  import.meta.glob('./TimeEntries.tsx') as Record<string, () => Promise<Record<string, unknown>>>,
  'TimeEntries')

type Pop = 'status' | 'date' | 'tag' | null

const live = <T extends { deleted_at: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deleted_at === null)

interface Props {
  itemId: string
  onClose: () => void
  onOpen: (id: string) => void
}

export function TaskPanel({ itemId, onClose, onOpen }: Props) {
  const containers = live(useContainers())
  const [pop, setPop] = useState<Pop>(null)
  const [full, setFull] = useState(false)
  const [addingSub, setAddingSub] = useState(false)
  const [preview, setPreview] = useState(true)
  const [showEmpty, setShowEmpty] = useState(false)
  const [managing, setManaging] = useState(false)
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

  const item = data?.item
  const all = data?.all
  const isRunning = !!item && running.some((e) => e.item_id === item.id)
  // Prev/next walk the tasks of the same container in list order.
  const neighbours = useMemo(() => {
    if (!item || !all) return { prev: null as Item | null, next: null as Item | null }
    const sibs = all.filter((i) => i.container_id === item.container_id && !i.parent_item_id)
      .sort((a, b) => a.position - b.position)
    const at = sibs.findIndex((i) => i.id === item.id)
    return { prev: sibs[at - 1] ?? null, next: sibs[at + 1] ?? null }
  }, [item, all])

  useEffect(() => {
    if (!item) return
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
    const onKey = (e: KeyboardEvent) => {
      const claim = () => { e.preventDefault(); e.stopImmediatePropagation() }
      if (e.ctrlKey && e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const to = e.key === 'ArrowDown' ? neighbours.next : neighbours.prev
        claim()
        if (to) onOpen(to.id)
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey || !e.shiftKey || typing(e.target)) return
      const open = (p: Pop) => { claim(); setPop(p) }
      if (e.code === 'KeyS') open('status')
      else if (e.code === 'KeyD') open('date')
      else if (e.code === 'KeyL') open('tag')
      else if (e.code === 'KeyT') { claim(); setAddingSub(true) }
      else if (e.code === 'Period' || e.key === '.' || e.key === '>') {
        claim()
        void toggleTaskTimer(item.id)
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [item, neighbours, onOpen])

  if (data === undefined) return null
  if (data === null || !item || !all) {
    return (
      <Modal title="Task" onClose={onClose}>
        <p className="pad">This task no longer exists.</p>
      </Modal>
    )
  }
  const { entries, links, tags, lists, listItems, defs, values, comments, atts, usedInList } = data
  const path = containerPath(containers, item.container_id)
    .map((id) => ({ id, name: containers.find((c) => c.id === id)?.name ?? '?' }))
  const update = (patch: Partial<Item>) => store.update('items', item.id, patch)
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
  const valueOf = (defId: string) =>
    values.find((v) => v.field_def_id === defId && v.deleted_at === null)?.value
  const filled = (defId: string) => {
    const v = valueOf(defId)
    return v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0)
  }
  const shownDefs = showEmpty ? myDefs : myDefs.filter((d) => filled(d.id))
  const hiddenCount = myDefs.length - shownDefs.length
  const tagById = new Map(live(tags).map((t) => [t.id, t]))
  const attached = new Set(live(links).map((l) => l.tag_id))
  const itemTags = [...attached].map((id) => tagById.get(id)).filter((t) => !!t)
  const left = remainingLabel(item, now)
  const tracked = trackedMs(entries, now)
  const desc = item.description_md ?? item.description ?? ''
  const hist = [
    ...live(comments).map((c) => ({ id: c.id, at: c.created_at, who: c.author, text: c.text })),
  ].sort((a, b) => a.at - b.at)
  const pick = (p: Exclude<Pop, null>) => ({
    open: pop === p, onOpenChange: (o: boolean) => setPop(o ? p : null),
  })

  return (
    <Modal title={item.name} onClose={onClose} wide full={full}>
      <div className="panel">
        <header className="panel-head">
          <nav className="crumbs" aria-label="Location">
            {path.map((p, i) => (
              <span key={p.id}>{i > 0 && ' / '}{p.name}</span>
            ))}
          </nav>
          <span className="spacer" />
          <button className="btn icon" aria-label="Previous task" disabled={!neighbours.prev}
            title="Previous task (Ctrl+Shift+Up)"
            onClick={() => neighbours.prev && onOpen(neighbours.prev.id)}>↑</button>
          <button className="btn icon" aria-label="Next task" disabled={!neighbours.next}
            title="Next task (Ctrl+Shift+Down)"
            onClick={() => neighbours.next && onOpen(neighbours.next.id)}>↓</button>
          <button className="btn icon" aria-label={full ? 'Collapse task' : 'Expand task'}
            aria-pressed={full} onClick={() => setFull(!full)}>{full ? '⤡' : '⤢'}</button>
          <button className="btn icon" aria-label="Close" onClick={onClose}>✕</button>
        </header>

        <div className="panel-body">
          <div className="panel-main">
            {parent && (
              <button className="link small" onClick={() => onOpen(parent.id)}>
                Subtask of {parent.name}
              </button>
            )}
            <Draft className="title-input" label="Name" value={item.name}
              onCommit={(v) => v.trim() && void update({ name: v.trim() })} />

            <div className="prop-grid">
              <div className="prop"><span className="prop-name">Status</span>
                <StatusPicker status={item.status} {...pick('status')}
                  onChange={(s) => void store.setStatus(item.id, s)} />
              </div>
              <div className="prop"><span className="prop-name">Dates</span>
                <DatePicker value={{ start_at: item.start_at, due_at: item.due_at }} now={now}
                  {...pick('date')} onChange={(p) => void update(p)}
                  recurrence={RecurrenceEditor ? (
                    <Suspense fallback={null}><RecurrenceEditor itemId={item.id} /></Suspense>
                  ) : undefined} />
                {left && <span className={`left${left.endsWith('over') ? ' over' : ''}`}>{left}</span>}
              </div>
              <div className="prop"><span className="prop-name">Time estimate</span>
                <EstimateInput ms={item.time_estimate_ms}
                  onCommit={(ms) => void update({ time_estimate_ms: ms })} />
              </div>
              <div className="prop"><span className="prop-name">Track time</span>
                <button className={`btn${isRunning ? ' danger' : ''}`}
                  title="Start or stop (Shift+.)"
                  onClick={() => void (isRunning ? store.stopTimer() : store.startTimer(item.id))}>
                  {isRunning ? '■ Stop' : '▶ Start'}
                </button>
                <span className="muted small">{formatDuration(tracked)} tracked</span>
              </div>
              <div className="prop"><span className="prop-name">Tags</span>
                <span className="chips">
                  {itemTags.map((t) => (
                    <span key={t.id} className="chip" style={tagStyle(t)}>{t.name}
                      <button className="icon-btn" aria-label={`Remove tag ${t.name}`}
                        onClick={() => void store.removeTag(item.id, t.id)}>×</button>
                    </span>
                  ))}
                  <TagPicker itemId={item.id} tags={live(tags)} attached={attached} {...pick('tag')} />
                </span>
              </div>
            </div>

            <h3>Description</h3>
            <div className="seg" role="tablist" aria-label="Description mode">
              <button role="tab" aria-selected={preview} className={preview ? 'on' : ''}
                onClick={() => setPreview(true)}>Preview</button>
              <button role="tab" aria-selected={!preview} className={!preview ? 'on' : ''}
                onClick={() => setPreview(false)}>Edit</button>
            </div>
            {preview ? (
              <div className="md" aria-label="Description preview" onDoubleClick={() => setPreview(false)}
                dangerouslySetInnerHTML={{ __html: desc ? renderMarkdown(desc)
                  : '<p class="muted">No description. Double-click to write one.</p>' }} />
            ) : (
              <Draft multiline label="Description (markdown)" className="desc" placeholder="Markdown"
                value={desc} onCommit={(v) => void update({ description_md: v })} />
            )}

            <div className="section-head">
              <h3>Custom fields</h3>
              <span className="spacer" />
              {hiddenCount > 0 && !showEmpty && (
                <button className="link small" onClick={() => setShowEmpty(true)}>
                  Show {hiddenCount} empty
                </button>
              )}
              {showEmpty && myDefs.length > 0 && (
                <button className="link small" onClick={() => setShowEmpty(false)}>Hide empty</button>
              )}
              <button className="link small" onClick={() => setManaging(true)}>Manage fields</button>
            </div>
            {shownDefs.length > 0 && (
              <div className="fields">
                {shownDefs.map((d) => (
                  <FieldEditor key={d.id} def={d} value={valueOf(d.id)}
                    onChange={(v) => void store.setFieldValue(item.id, d.id, v)} />
                ))}
              </div>
            )}
            {managing && <FieldManager containerId={item.container_id}
              onClose={() => setManaging(false)} />}

            <h3>Subtasks</h3>
            <Subtasks parent={item} all={all} onOpen={onOpen} adding={addingSub}
              onAddingChange={setAddingSub} />
            {!addingSub && (
              <button className="link small" onClick={() => setAddingSub(true)}>+ Add subtask</button>
            )}

            <h3>Checklists</h3>
            {live(lists).sort((a, b) => a.position - b.position).map((l) => (
              <Checklist key={l.id} id={l.id} name={l.name}
                items={live(listItems).filter((i) => i.checklist_id === l.id)} />
            ))}
            <AddLine label="New checklist" button="Add checklist"
              onAdd={(n) => store.createChecklist(item.id, n)} />

            <h3>Time entries</h3>
            {TimeEntries ? (
              <Suspense fallback={null}><TimeEntries itemId={item.id} /></Suspense>
            ) : <Entries itemId={item.id} entries={live(entries)} now={now} />}

            <details className="move">
              <summary>Move</summary>
              <div className="props">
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
              </div>
            </details>
          </div>

          <aside className="panel-side" aria-label="Activity">
            <h3>Activity</h3>
            <p className="muted small">Read-only history from ClickUp.</p>
            {hist.length === 0 && live(atts).length === 0 && <p className="muted small">None.</p>}
            {hist.map((c) => (
              <div key={c.id} className="comment">
                <span className="muted small">
                  {c.who ?? 'Unknown'} · {new Date(c.at).toLocaleString('en-GB')}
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
            <p className="muted small">{isClosed(item.status) && item.done_at
              ? `Closed ${new Date(item.done_at).toLocaleDateString('en-GB')}` : ''}</p>
          </aside>
        </div>
      </div>
    </Modal>
  )
}

function EstimateInput({ ms, onCommit }: { ms: number | null; onCommit: (ms: number | null) => void }) {
  const [bad, setBad] = useState(false)
  return (
    <Draft label="Time estimate" className={bad ? 'invalid' : ''} placeholder="e.g. 1d 4h"
      value={formatEstimate(ms)}
      onCommit={(v) => {
        const parsed = parseEstimate(v)
        setBad(parsed === undefined)
        if (parsed !== undefined) onCommit(parsed)
      }} />
  )
}

function Entries({ itemId, entries, now }: {
  itemId: string; entries: TimeEntry[]; now: number
}) {
  const [start, setStart] = useState(() => toLocalInput(Date.now() - 3_600_000))
  const [end, setEnd] = useState(() => toLocalInput(Date.now()))
  const s = fromLocalInput(start)
  const e = fromLocalInput(end)
  const valid = s !== null && e !== null && e > s
  const total = trackedMs(entries, now)
  return (
    <div>
      <p className="muted small">Total tracked {formatDuration(total)}</p>
      <table className="entries">
        <tbody>
          {[...entries].sort((a, b) => b.start_at - a.start_at).map((x) => (
            <tr key={x.id}>
              <td><Draft type="datetime-local" label="Entry start" value={toLocalInput(x.start_at)}
                onCommit={(v) => {
                  const t = fromLocalInput(v)
                  if (t !== null) void store.editEntry(x.id, t, x.end_at)
                }} /></td>
              <td>{x.end_at === null
                ? <em className="running">running {formatClock(now - x.start_at)}</em> : (
                  <Draft type="datetime-local" label="Entry end" value={toLocalInput(x.end_at)}
                    onCommit={(v) => {
                      const t = fromLocalInput(v)
                      if (t !== null && t > x.start_at) void store.editEntry(x.id, x.start_at, t)
                    }} />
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
