import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { store } from '../data/store'
import { useContainers, useNow, usePersisted, useStatusColors } from '../app'
import { formatClock, formatDuration, fromLocalInput, toLocalInput } from '../lib/format'
import { containerPath } from '../lib/tree'
import { relevantDefs } from '../lib/fields'
import { linksOf } from '../lib/links'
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
import { isTouch, withKeys } from '../lib/touch'
import { Popover } from './Popover'
import { SpaceAvatar } from './Sidebar'
import {
  ChevronDown,
  ChevronUp,
  CircleUser,
  Clock,
  Folder,
  Hourglass,
  ListChecks,
  Maximize2,
  Minimize2,
  Play,
  PriorityFlag,
  PRIORITIES,
  priorityInfo,
  SquareCheckBig,
  Square,
  StatusIcon,
  SubtaskIcon,
  Tag,
  Timer,
  X,
  Calendar,
  Caret,
  Plus,
  Paperclip,
  Sigma,
  Repeat,
  CircleDot,
} from './icons'

// Optional components owned by other areas: rendered only when their file exists.
const named = <P,>(mods: Record<string, () => Promise<Record<string, unknown>>>, key: string) => {
  const load = Object.values(mods)[0]
  return load ? lazy(() => load().then((m) => ({ default: m[key] as ComponentType<P> }))) : null
}
const RecurrenceEditor = named<{ itemId: string; onDone?: () => void }>(
  import.meta.glob('./RecurrenceEditor.tsx') as Record<
    string,
    () => Promise<Record<string, unknown>>
  >,
  'RecurrenceEditor',
)
const TimeEntries = named<{ itemId: string }>(
  import.meta.glob('./TimeEntries.tsx') as Record<string, () => Promise<Record<string, unknown>>>,
  'TimeEntries',
)

type Pop = 'status' | 'date' | 'tag' | 'priority' | null

const live = <T extends { deleted_at: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deleted_at === null)

interface Props {
  itemId: string
  onClose: () => void
  onOpen: (id: string) => void
}

export function TaskPanel({ itemId, onClose, onOpen }: Props) {
  const containers = live(useContainers())
  const statusColors = useStatusColors()
  const [pop, setPop] = useState<Pop>(null)
  const [full, setFull] = useState(false)
  const [addingSub, setAddingSub] = useState(false)
  const [preview, setPreview] = useState(true)
  const [fieldsOpen, setFieldsOpen] = usePersisted('block.panel.fieldsOpen', true)
  const [managing, setManaging] = useState(false)
  const [comment, setComment] = useState('')
  const data = useLiveQuery(async () => {
    const item = await db.items.get(itemId)
    if (!item) return null
    const all = live(await db.items.toArray())
    const [entries, links, tags, lists, listItems, defs, values, comments, atts, locations, deps] =
      await Promise.all([
        db.time_entries.where('item_id').equals(itemId).toArray(),
        db.item_tags.where('item_id').equals(itemId).toArray(),
        db.tags.toArray(),
        db.checklists.where('item_id').equals(itemId).toArray(),
        db.checklist_items.toArray(),
        db.field_defs.toArray(),
        db.field_values.where('item_id').equals(itemId).toArray(),
        db.comments.where('item_id').equals(itemId).toArray(),
        db.attachments.where('item_id').equals(itemId).toArray(),
        db.field_locations.toArray(),
        Promise.all([
          db.item_links.where('item_id').equals(itemId).toArray(),
          db.item_links.where('other_item_id').equals(itemId).toArray(),
        ]).then(([a, b]) => [...a, ...b]),
      ])
    const siblings = await db.items.where('container_id').equals(item.container_id).primaryKeys()
    const used = await db.field_values.where('item_id').anyOf(siblings).toArray()
    const usedInList = new Set(used.filter((v) => v.deleted_at === null).map((v) => v.field_def_id))
    return {
      item,
      all,
      entries,
      links,
      tags,
      lists,
      listItems,
      defs,
      values,
      comments,
      atts,
      locations,
      deps,
      usedInList,
    }
  }, [itemId])
  const running = useLiveQuery(
    async () =>
      (await db.time_entries.toArray()).filter((e) => e.end_at === null && e.deleted_at === null),
    [],
    [],
  )
  const now = useNow(1000, running.length > 0)

  const item = data?.item
  const all = data?.all
  const isRunning = !!item && running.some((e) => e.item_id === item.id)
  // Prev/next walk the tasks of the same container in list order.
  const neighbours = useMemo(() => {
    if (!item || !all) return { prev: null as Item | null, next: null as Item | null }
    const sibs = all
      .filter((i) => i.container_id === item.container_id && !i.parent_item_id)
      .sort((a, b) => a.position - b.position)
    const at = sibs.findIndex((i) => i.id === item.id)
    return { prev: sibs[at - 1] ?? null, next: sibs[at + 1] ?? null }
  }, [item, all])

  useEffect(() => {
    if (!item) return
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement &&
      (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
    const onKey = (e: KeyboardEvent) => {
      const claim = () => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      if (e.ctrlKey && e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const to = e.key === 'ArrowDown' ? neighbours.next : neighbours.prev
        claim()
        if (to) onOpen(to.id)
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey || !e.shiftKey || typing(e.target)) return
      const open = (p: Pop) => {
        claim()
        setPop(p)
      }
      if (e.code === 'KeyS') open('status')
      else if (e.code === 'KeyD') open('date')
      else if (e.code === 'KeyL') open('tag')
      else if (e.code === 'KeyT') {
        claim()
        setAddingSub(true)
      } else if (e.code === 'Period' || e.key === '.' || e.key === '>') {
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
  const { locations, deps } = data
  const taskLinks = linksOf(deps, item.id)
  const path = containerPath(containers, item.container_id).map((id) => ({
    id,
    name: containers.find((c) => c.id === id)?.name ?? '?',
  }))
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
  const myDefs = relevantDefs(live(defs), scope, ownValues, usedInList, locations)
  const valueOf = (defId: string) =>
    values.find((v) => v.field_def_id === defId && v.deleted_at === null)?.value
  const shownDefs = [...myDefs].sort((a, b) => a.name.localeCompare(b.name))
  const tagById = new Map(live(tags).map((t) => [t.id, t]))
  const attached = new Set(live(links).map((l) => l.tag_id))
  const itemTags = [...attached].map((id) => tagById.get(id)).filter((t) => !!t)
  const left = remainingLabel(item, now)
  const tracked = trackedMs(entries, now)
  const desc = item.description_md ?? item.description ?? ''
  const hist = [
    ...live(comments).map((c) => ({ id: c.id, at: c.created_at, who: c.author, text: c.text })),
  ].sort((a, b) => a.at - b.at)
  const remaining = item.time_estimate_ms === null ? null : item.time_estimate_ms - tracked
  const pathRows = path.map((p) => containers.find((c) => c.id === p.id)).filter((c) => !!c)
  const space = pathRows[0]
  const pick = (p: Exclude<Pop, null>) => ({
    open: pop === p,
    onOpenChange: (o: boolean) => setPop(o ? p : null),
  })

  const prop = (icon: ReactNode, name: string, body: ReactNode) => (
    <div className="prop">
      <span className="prop-name">
        {icon}
        {name}
      </span>
      <span className="prop-val">{body}</span>
    </div>
  )
  const empty = <span className="empty">Empty</span>

  return (
    <Modal title={item.name} onClose={onClose} wide full={full}>
      <div className="panel">
        <header className="panel-head">
          <button
            className="hbtn"
            aria-label="Previous task"
            disabled={!neighbours.prev}
            title={withKeys('Previous task', 'Ctrl+Shift+Up')}
            onClick={() => neighbours.prev && onOpen(neighbours.prev.id)}
          >
            <ChevronUp size={16} />
          </button>
          <button
            className="hbtn"
            aria-label="Next task"
            disabled={!neighbours.next}
            title={withKeys('Next task', 'Ctrl+Shift+Down')}
            onClick={() => neighbours.next && onOpen(neighbours.next.id)}
          >
            <ChevronDown size={16} />
          </button>
          <nav className="crumbs" aria-label="Location">
            {pathRows.map((c, i) => (
              <span key={c.id} className="crumb">
                {i > 0 && <span className="crumb-sep">/</span>}
                {i === 0 ? (
                  <SpaceAvatar space={c} size={16} />
                ) : c.source_kind === 'folder' ? (
                  <Folder size={14} />
                ) : (
                  <ListChecks size={14} style={{ color: space?.color ?? undefined }} />
                )}
                <span>{c.name}</span>
              </span>
            ))}
          </nav>
          <span className="spacer" />
          <button
            className="hbtn"
            aria-label={full ? 'Collapse task' : 'Expand task'}
            aria-pressed={full}
            title={full ? 'Exit full screen' : 'Full screen'}
            onClick={() => setFull(!full)}
          >
            {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <button className="hbtn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <X size={18} />
          </button>
        </header>

        <div className="panel-body">
          <div className="panel-main">
            <div className="panel-col">
              <div className="type-row">
                <span className="type-chip">
                  <StatusIcon status="todo" size={12} /> Task
                </span>
              </div>
              {parent && (
                <button className="parent-link" onClick={() => onOpen(parent.id)}>
                  <span className="muted">Subtask of</span>
                  <StatusIcon
                    status={parent.status}
                    color={statusColors.colorOf(parent)}
                    size={12}
                  />
                  <span>{parent.name}</span>
                </button>
              )}
              <div className="title-row">
                {item.parent_item_id && <SubtaskIcon size={18} className="title-sub" />}
                <Draft
                  className="title-input"
                  label="Name"
                  value={item.name}
                  onCommit={(v) => v.trim() && void update({ name: v.trim() })}
                />
              </div>

              <div className="prop-grid">
                <div className="prop-col">
                  {prop(
                    <CircleDot size={15} className="pi" />,
                    'Status',
                    <StatusPicker
                      status={item.status}
                      palette={statusColors.paletteOf(item.container_id)}
                      color={statusColors.colorOf(item)}
                      {...pick('status')}
                      onChange={(s) => void store.setStatus(item.id, s)}
                    />,
                  )}
                  {prop(
                    <Calendar size={15} className="pi" />,
                    'Dates',
                    <>
                      <DatePicker
                        value={{ start_at: item.start_at, due_at: item.due_at }}
                        now={now}
                        {...pick('date')}
                        onChange={(p) => void update(p)}
                        recurrence={
                          RecurrenceEditor
                            ? (done) => (
                                <Suspense fallback={null}>
                                  <RecurrenceEditor itemId={item.id} onDone={done} />
                                </Suspense>
                              )
                            : undefined
                        }
                      />
                      {left && (
                        <span className={`left${left.endsWith('over') ? ' over' : ''}`}>
                          {left}
                        </span>
                      )}
                    </>,
                  )}
                  {prop(
                    <Hourglass size={15} className="pi" />,
                    'Time estimate',
                    <EstimateInput
                      ms={item.time_estimate_ms}
                      onCommit={(ms) => void update({ time_estimate_ms: ms })}
                    />,
                  )}
                  {prop(
                    <Clock size={15} className="pi" />,
                    'Time remaining',
                    remaining === null ? (
                      empty
                    ) : (
                      <span className={remaining < 0 ? 'red' : ''}>
                        {remaining < 0
                          ? `${formatDuration(-remaining)} over`
                          : formatDuration(remaining)}
                      </span>
                    ),
                  )}
                </div>
                <div className="prop-col">
                  {prop(
                    <CircleUser size={15} className="pi" />,
                    'Assignees',
                    <span className="assignee">
                      <span className="me">N</span>Me
                    </span>,
                  )}
                  {prop(
                    <PriorityFlag priority={null} size={15} className="pi" />,
                    'Priority',
                    <PriorityPicker
                      value={item.priority ?? null}
                      {...pick('priority')}
                      onChange={(v) => void update({ priority: v })}
                    />,
                  )}
                  {prop(
                    <Timer size={15} className="pi" />,
                    'Track time',
                    <button
                      className={`track${isRunning ? ' on' : ''}`}
                      title="Start or stop (Shift+.)"
                      onClick={() =>
                        void (isRunning ? store.stopTimer() : store.startTimer(item.id))
                      }
                    >
                      {isRunning ? (
                        <Square size={9} fill="currentColor" />
                      ) : (
                        <Play size={9} fill="currentColor" />
                      )}
                      <span>
                        {isRunning ? 'Stop' : tracked > 0 ? formatDuration(tracked) : 'Start'}
                      </span>
                    </button>,
                  )}
                  {prop(
                    <Tag size={15} className="pi" />,
                    'Tags',
                    <span className="chips">
                      {itemTags.map((t) => (
                        <span key={t.id} className="chip" style={tagStyle(t)}>
                          {t.name}
                          <button
                            className="icon-btn"
                            aria-label={`Remove tag ${t.name}`}
                            onClick={() => void store.removeTag(item.id, t.id)}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                      <TagPicker
                        itemId={item.id}
                        tags={live(tags)}
                        attached={attached}
                        {...pick('tag')}
                      />
                    </span>,
                  )}
                </div>
              </div>

              <section className="desc-block" aria-label="Description">
                {preview ? (
                  <div
                    className={`md${desc ? '' : ' placeholder'}`}
                    role="button"
                    tabIndex={0}
                    aria-label="Edit description"
                    onClick={(e) => {
                      if (!(e.target as HTMLElement).closest('a')) setPreview(false)
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && setPreview(false)}
                    dangerouslySetInnerHTML={{
                      __html: desc ? renderMarkdown(desc) : '<p>Add description</p>',
                    }}
                  />
                ) : (
                  <Draft
                    multiline
                    autoFocus
                    label="Description (markdown)"
                    className="desc"
                    placeholder="Write in markdown"
                    value={desc}
                    onCommit={(v) => {
                      void update({ description_md: v })
                      setPreview(true)
                    }}
                  />
                )}
              </section>

              <section className="fields-block" aria-label="Fields">
                <div className="block-head">
                  <button
                    className="block-toggle"
                    aria-expanded={fieldsOpen}
                    onClick={() => setFieldsOpen(!fieldsOpen)}
                  >
                    <Caret open={fieldsOpen} size={9} /> Fields
                  </button>
                  <span className="spacer" />
                  <button
                    className="hbtn"
                    aria-label="Manage fields"
                    title="Manage fields"
                    onClick={() => setManaging(true)}
                  >
                    <Plus size={15} />
                  </button>
                </div>
                {fieldsOpen && (
                  <div className="fields">
                    {shownDefs.map((d) => (
                      <FieldEditor
                        key={d.id}
                        def={d}
                        value={valueOf(d.id)}
                        onChange={(v) => void store.setFieldValue(item.id, d.id, v)}
                      />
                    ))}
                    {shownDefs.length === 0 && (
                      <p className="empty pad-l">No fields on this list.</p>
                    )}
                  </div>
                )}
              </section>
              {managing && (
                <FieldManager containerId={item.container_id} onClose={() => setManaging(false)} />
              )}

              <section className="action-block" aria-label="Subtasks">
                <Subtasks
                  parent={item}
                  all={all}
                  onOpen={onOpen}
                  adding={addingSub}
                  onAddingChange={setAddingSub}
                />
                {!addingSub && (
                  <button className="action-row" onClick={() => setAddingSub(true)}>
                    <SubtaskIcon size={15} /> Add subtask
                  </button>
                )}
              </section>
              {(
                [
                  ['Waiting on', taskLinks.waitingOn],
                  ['Blocking', taskLinks.blocking],
                  ['Linked tasks', taskLinks.linked],
                ] as const
              ).map(([title, ids]) => {
                const tasks = ids.map((id) => all.find((i) => i.id === id)).filter((i) => !!i)
                return (
                  tasks.length > 0 && (
                    <section key={title} className="action-block" aria-label={title}>
                      <div className="muted small">{title}</div>
                      <ul className="plain">
                        {tasks.map((t) => (
                          <li key={t.id}>
                            <button className="link" onClick={() => onOpen(t.id)}>
                              <StatusIcon
                                status={t.status}
                                color={statusColors.colorOf(t)}
                                size={12}
                              />{' '}
                              {t.name}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )
                )
              })}
              <section className="action-block" aria-label="Checklists">
                {live(lists)
                  .sort((a, b) => a.position - b.position)
                  .map((l) => (
                    <Checklist
                      key={l.id}
                      id={l.id}
                      name={l.name}
                      items={live(listItems).filter((i) => i.checklist_id === l.id)}
                    />
                  ))}
                <AddLine
                  label="Create checklist"
                  button="Add checklist"
                  icon={<SquareCheckBig size={15} />}
                  onAdd={(n) => store.createChecklist(item.id, n)}
                />
              </section>
              <section className="action-block" aria-label="Time entries">
                <div className="block-head">
                  <span className="block-title">
                    <Sigma size={15} /> Time tracked
                  </span>
                </div>
                {TimeEntries ? (
                  <Suspense fallback={null}>
                    <TimeEntries itemId={item.id} />
                  </Suspense>
                ) : (
                  <Entries itemId={item.id} entries={live(entries)} now={now} />
                )}
              </section>
              {live(atts).length > 0 && (
                <section className="action-block" aria-label="Attachments">
                  <div className="block-head">
                    <span className="block-title">
                      <Paperclip size={15} /> Attachments
                    </span>
                  </div>
                  <ul className="atts">
                    {live(atts).map((a) => (
                      <li key={a.id}>
                        {a.url ? (
                          <a href={a.url} target="_blank" rel="noreferrer">
                            {a.title ?? a.url}
                          </a>
                        ) : (
                          (a.title ?? 'Attachment')
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <details className="move">
                <summary>
                  <Repeat size={14} /> Move to another list or parent
                </summary>
                <div className="props">
                  <label>
                    List
                    <select
                      value={item.container_id}
                      onChange={(e) => void update({ container_id: e.target.value })}
                    >
                      {containers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {containerPath(containers, c.id)
                            .map((id) => containers.find((x) => x.id === id)?.name)
                            .join(' / ')}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Parent task
                    <select
                      value={item.parent_item_id ?? ''}
                      onChange={(e) => void update({ parent_item_id: e.target.value || null })}
                    >
                      <option value="">None</option>
                      {all
                        .filter((i) => i.container_id === item.container_id && !blocked.has(i.id))
                        .map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.name}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
              </details>
            </div>
          </div>

          <aside className="panel-side" aria-label="Activity">
            <header className="side-title">
              <strong>Activity</strong>
              <span className="muted">
                Created{' '}
                {new Date(item.created_at).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                })}
              </span>
            </header>
            <div className="feed">
              {isClosed(item.status) && item.done_at && (
                <p className="feed-row">
                  <span>
                    <b>You</b> closed this task
                  </span>
                  <time>{feedTime(item.done_at)}</time>
                </p>
              )}
              {hist.map((c) => (
                <div key={c.id} className="comment">
                  <div className="comment-head">
                    <span className="me">{(c.who ?? '?').slice(0, 1).toUpperCase()}</span>
                    <b>{c.who ?? 'Unknown'}</b>
                    <time>{feedTime(c.at)}</time>
                  </div>
                  <p>{c.text}</p>
                </div>
              ))}
              {hist.length === 0 && !item.done_at && <p className="feed-empty">No activity yet.</p>}
            </div>
            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault()
                void store.addComment(item.id, comment)
                setComment('')
              }}
            >
              <textarea
                aria-label="Write a comment"
                placeholder="Write a comment..."
                value={comment}
                rows={2}
                onChange={(e) => setComment(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey))
                    e.currentTarget.form?.requestSubmit()
                }}
              />
              <div className="composer-bar">
                {!isTouch() && <span className="muted small">Ctrl+Enter to send</span>}
                <button type="submit" className="btn save" disabled={!comment.trim()}>
                  Comment
                </button>
              </div>
            </form>
          </aside>
        </div>
      </div>
    </Modal>
  )
}

const feedTime = (ms: number) => {
  const d = new Date(ms)
  const today = new Date().toDateString() === d.toDateString()
  return today
    ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function PriorityPicker({
  value,
  onChange,
  open,
  onOpenChange,
}: {
  value: number | null
  onChange: (v: number | null) => void
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const info = priorityInfo(value)
  return (
    <span className="date-picker">
      <button
        type="button"
        className="prop-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Priority: ${info?.label ?? 'none'}`}
        onClick={() => onOpenChange(!open)}
      >
        {info ? (
          <>
            <PriorityFlag priority={value} size={14} /> {info.label}
          </>
        ) : (
          <span className="empty">Empty</span>
        )}
      </button>
      {open && (
        <Popover label="Choose priority" onClose={() => onOpenChange(false)}>
          <div role="listbox" aria-label="Priority">
            {PRIORITIES.map((p) => (
              <button
                key={p.value}
                type="button"
                className="pop-row"
                role="option"
                aria-selected={p.value === value}
                onClick={() => {
                  onChange(p.value)
                  onOpenChange(false)
                }}
              >
                <PriorityFlag priority={p.value} size={14} /> {p.label}
              </button>
            ))}
            <button
              type="button"
              className="pop-row"
              role="option"
              aria-selected={value === null}
              onClick={() => {
                onChange(null)
                onOpenChange(false)
              }}
            >
              <X size={14} /> Clear
            </button>
          </div>
        </Popover>
      )}
    </span>
  )
}

function EstimateInput({
  ms,
  onCommit,
}: {
  ms: number | null
  onCommit: (ms: number | null) => void
}) {
  const [bad, setBad] = useState(false)
  return (
    <Draft
      label="Time estimate"
      className={bad ? 'invalid' : ''}
      placeholder="Empty"
      value={formatEstimate(ms)}
      onCommit={(v) => {
        const parsed = parseEstimate(v)
        setBad(parsed === undefined)
        if (parsed !== undefined) onCommit(parsed)
      }}
    />
  )
}

function Entries({ itemId, entries, now }: { itemId: string; entries: TimeEntry[]; now: number }) {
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
          {[...entries]
            .sort((a, b) => b.start_at - a.start_at)
            .map((x) => (
              <tr key={x.id}>
                <td>
                  <Draft
                    type="datetime-local"
                    label="Entry start"
                    value={toLocalInput(x.start_at)}
                    onCommit={(v) => {
                      const t = fromLocalInput(v)
                      if (t !== null) void store.editEntry(x.id, t, x.end_at)
                    }}
                  />
                </td>
                <td>
                  {x.end_at === null ? (
                    <em className="running">running {formatClock(now - x.start_at)}</em>
                  ) : (
                    <Draft
                      type="datetime-local"
                      label="Entry end"
                      value={toLocalInput(x.end_at)}
                      onCommit={(v) => {
                        const t = fromLocalInput(v)
                        if (t !== null && t > x.start_at) void store.editEntry(x.id, x.start_at, t)
                      }}
                    />
                  )}
                </td>
                <td className="num">{formatDuration((x.end_at ?? now) - x.start_at)}</td>
                <td>
                  <button
                    className="icon-btn"
                    aria-label="Delete time entry"
                    onClick={() => void store.remove('time_entries', x.id)}
                  >
                    <X size={13} />
                  </button>
                </td>
              </tr>
            ))}
        </tbody>
      </table>
      <form
        className="addline"
        onSubmit={(ev) => {
          ev.preventDefault()
          if (valid) void store.addManualEntry(itemId, s, e)
        }}
      >
        <input
          type="datetime-local"
          aria-label="New entry start"
          value={start}
          onChange={(ev) => setStart(ev.target.value)}
        />
        <input
          type="datetime-local"
          aria-label="New entry end"
          value={end}
          onChange={(ev) => setEnd(ev.target.value)}
        />
        <button className="btn" type="submit" disabled={!valid}>
          Add time
        </button>
      </form>
    </div>
  )
}
