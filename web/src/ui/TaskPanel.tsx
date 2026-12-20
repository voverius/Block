import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { store } from '../data/store'
import { useSettings } from '../data/settings'
import { useContainers, useIsMobile, useItems, useNow, useStatusColors } from '../app'
import { containerKind, containerPath } from '../lib/tree'
import { rowsForPath } from '../lib/status'
import { statusNameOf } from '../lib/views'
import { dropStatus } from '../lib/listDnd'
import { relevantDefs } from '../lib/fields'
import { linksOf } from '../lib/links'
import { renderMarkdown } from '../lib/markdown'
import { formatDateRange } from '../lib/dates'
import { existingSeries, suggestionFor, weekdaysLabel } from '../lib/recurrenceInfer'
import { compactRange, repeatText } from '../lib/taskModal'
import { toggleTaskTimer } from '../lib/timerShortcuts'
import type { Item } from '../lib/types'
import { Checklist } from './Checklist'
import { Draft } from './Draft'
import { inSlash, type SlashConfig } from './SlashField'
import { makeActions } from '../data/actions'
import type { SlashId } from '../lib/slash'
import { FieldEditor } from './FieldEditor'
import { FieldManager } from './FieldManager'
import { Modal } from './Modal'
import { RecurrenceEditor } from './RecurrenceEditor'
import { SeriesSection, useSeriesSuggestions } from './SeriesSuggestion'
import { ListPick, ParentPick, noteRecentList } from './SlashPickers'
import { StatusPicker } from './StatusPicker'
import { Subtasks } from './Subtasks'
import { TimerAction, TrackedValue, useTrackedMs } from './TaskTimer'
import { DateTimeRange, IconButton, Menu, Popover, showToast } from './controls'
import { withKeys } from '../lib/touch'
import { OPEN_REPEAT_EVENT } from '../lib/useReminders'
import { formatRoute, router } from '../lib/route'
import { copyText } from '../lib/copy'
import { SpaceAvatar } from './Sidebar'
import { Ellipsis, Folder, FolderInput, ListChecks, Paperclip, Plus, StatusIcon, X } from './icons'

type Pop = 'status' | 'date' | 'repeat' | 'move' | 'menu' | 'parent' | null

const actions = makeActions(store)
const TASK_IDS: SlashId[] = [
  'move',
  'status',
  'due',
  'start',
  'today',
  'closed',
  'subtask',
  'block',
  'waiting',
  'checklist',
]
const DESC_IDS: SlashId[] = [
  ...TASK_IDS.filter((i) => i !== 'checklist'),
  'h1',
  'h2',
  'h3',
  'bullets',
  'numbered',
  'checkbox',
  'quote',
  'code',
  'divider',
]

/**
 * The last "open Repeat" request (the auto-repeat toast's Edit): a modal that mounts just after
 * it, for that task, opens its Repeat popover.
 */
let repeatAsk: { id: string; at: number } | null = null
const REPEAT_ASK_MS = 3000
if (typeof window !== 'undefined') {
  window.addEventListener(OPEN_REPEAT_EVENT, (e) => {
    const id = (e as CustomEvent<unknown>).detail
    if (typeof id === 'string') repeatAsk = { id, at: Date.now() }
  })
}
const takeRepeatAsk = (itemId: string) => {
  const ask = repeatAsk
  if (!ask || ask.id !== itemId || Date.now() - ask.at > REPEAT_ASK_MS) return false
  repeatAsk = null
  return true
}

const live = <T extends { deleted_at: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deleted_at === null)

interface Props {
  itemId: string
  onClose: () => void
  onOpen: (id: string) => void
  /** Opens a space, folder or list (the breadcrumb segments); plain text when absent. */
  onNavigate?: (containerId: string) => void
}

/**
 * One label | value cell of the properties grid. Labels sit in a 120px column; a value never
 * wraps (the grid turns to one column rather than truncate one).
 */
function Prop({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`tp-prop${wide ? ' wide' : ''}`}>
      <span className="tp-label">{label}</span>
      <span className="tp-val">{children}</span>
    </div>
  )
}

/** The Repeat property: the series' days and time, a detected pattern, or `–`. */
function RepeatValue({
  itemId,
  open,
  onOpenChange,
  onOpen,
}: {
  itemId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpen: (id: string) => void
}) {
  const settings = useSettings()
  const items = useItems()
  const recurrences = useLiveQuery(() => db.recurrences.toArray(), [], [])
  const { all } = useSeriesSuggestions()
  const anchor = useRef<HTMLButtonElement>(null)
  const have = existingSeries(items, recurrences, itemId)
  const guess = have ? undefined : suggestionFor(all, itemId)
  const inferred = !!(have?.rule as { inferred?: unknown } | undefined)?.inferred
  const text = have
    ? repeatText({ rule: have.rule, inferred }, settings.timeFormat)
    : guess
      ? `Looks like ${weekdaysLabel(guess.weekdays)}`
      : null
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="tp-value"
        aria-label={`Repeat: ${text ?? 'none'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        {text ?? <span className="tp-dash">–</span>}
        {guess && <span className="tp-setup"> · Set up</span>}
      </button>
      {open && (
        <Popover
          label="Repeat"
          anchor={anchor}
          onClose={() => onOpenChange(false)}
          className="tp-repeat-pop"
        >
          {have || guess ? (
            <SeriesSection itemId={itemId} onOpen={onOpen} />
          ) : (
            <RecurrenceEditor itemId={itemId} onDone={() => onOpenChange(false)} />
          )}
        </Popover>
      )}
    </>
  )
}

/**
 * The task modal (screens 2): a 760px modal on desktop, a full-screen sheet on phones. Header,
 * title, then three regions: actions (status, the contextual timer action), properties (Dates on
 * its own row, then a two-column grid) and body (description, subtasks, checklists, add row).
 */
export function TaskPanel({ itemId, onClose, onOpen, onNavigate }: Props) {
  const containers = live(useContainers())
  const statusColors = useStatusColors()
  const settings = useSettings()
  const [pop, setPop] = useState<Pop>(null)
  const [addingSub, setAddingSub] = useState(false)
  const [newList, setNewList] = useState<string | null>(null)
  const [preview, setPreview] = useState(true)
  const [managing, setManaging] = useState(false)
  const [oneCol, setOneCol] = useState(false)
  const moveBtn = useRef<HTMLButtonElement>(null)
  const menuBtn = useRef<HTMLButtonElement>(null)
  const dateBtn = useRef<HTMLButtonElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const trackedMs = useTrackedMs(itemId)
  const phone = useIsMobile()
  const data = useLiveQuery(async () => {
    const item = await db.items.get(itemId)
    if (!item) return null
    const all = live(await db.items.toArray())
    const [lists, listItems, defs, values, atts, locations, deps, statuses] = await Promise.all([
      db.checklists.where('item_id').equals(itemId).toArray(),
      db.checklist_items.toArray(),
      db.field_defs.toArray(),
      db.field_values.where('item_id').equals(itemId).toArray(),
      db.attachments.where('item_id').equals(itemId).toArray(),
      db.field_locations.toArray(),
      Promise.all([
        db.item_links.where('item_id').equals(itemId).toArray(),
        db.item_links.where('other_item_id').equals(itemId).toArray(),
      ]).then(([a, b]) => [...a, ...b]),
      db.statuses.toArray(),
    ])
    const siblings = await db.items.where('container_id').equals(item.container_id).primaryKeys()
    const used = await db.field_values.where('item_id').anyOf(siblings).toArray()
    const usedInList = new Set(used.filter((v) => v.deleted_at === null).map((v) => v.field_def_id))
    return {
      item,
      all,
      lists,
      listItems,
      defs,
      values,
      atts,
      locations,
      deps,
      usedInList,
      statuses,
    }
  }, [itemId])
  const listId = data?.item.container_id
  useEffect(() => {
    if (listId) noteRecentList(listId)
  }, [listId])
  // Repeat opens on request: asked before this modal mounted, or while it is open.
  useEffect(() => {
    if (takeRepeatAsk(itemId)) setPop('repeat')
    const onAsk = (e: Event) => {
      if ((e as CustomEvent<unknown>).detail !== itemId) return
      repeatAsk = null
      setPop('repeat')
    }
    window.addEventListener(OPEN_REPEAT_EVENT, onAsk)
    return () => window.removeEventListener(OPEN_REPEAT_EVENT, onAsk)
  }, [itemId])
  // Re-render each minute so "Today" and relative dates stay right while the view is open.
  const now = useNow(60_000)

  const item = data?.item

  useEffect(() => {
    if (!item) return
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement &&
      (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !e.shiftKey || typing(e.target)) return
      const claim = () => {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      const open = (p: Pop) => {
        claim()
        setPop(p)
      }
      if (e.code === 'KeyS') open('status')
      else if (e.code === 'KeyD') open('date')
      else if (e.code === 'KeyM') open('move')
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
  }, [item])

  // Two columns unless a value would be cut: then one column (screens 2, Codex Q11). The check
  // runs again when the fields or the window change.
  const fieldKey = data
    ? `${data.defs.length}:${data.values.map((v) => `${v.field_def_id}=${String(v.value)}`).join()}`
    : ''
  useEffect(() => {
    const reset = () => setOneCol(false)
    window.addEventListener('resize', reset)
    return () => window.removeEventListener('resize', reset)
  }, [])
  useLayoutEffect(() => setOneCol(false), [fieldKey, trackedMs])
  useLayoutEffect(() => {
    if (oneCol || !grid.current) return
    const cut = [...grid.current.querySelectorAll<HTMLElement>('.tp-val, .tp-val > *')].some(
      (el) => el.scrollWidth > el.clientWidth + 1,
    )
    if (cut) setOneCol(true)
  }, [oneCol, fieldKey, trackedMs, data])

  if (data === undefined) return null
  if (data === null || !item) {
    return (
      <Modal title="Task" onClose={onClose} className="task-modal">
        <p className="tp-gone">This task no longer exists.</p>
      </Modal>
    )
  }
  const { all, lists, listItems, defs, values, atts, usedInList, locations, deps, statuses } = data
  const taskLinks = linksOf(deps, item.id)
  const update = (patch: Partial<Item>) => store.update('items', item.id, patch)
  const parent = all.find((i) => i.id === item.parent_item_id)
  const slash = (ids: SlashId[], extra?: Partial<SlashConfig>): SlashConfig => ({
    ids,
    dates: { start_at: item.start_at, due_at: item.due_at },
    excludeTask: item.id,
    containerId: item.container_id,
    onApply: (a) =>
      a.kind === 'subtask' ? setAddingSub(true) : void actions.applySlash(item.id, a),
    ...extra,
  })
  const pathIds = containerPath(containers, item.container_id)
  const statusRows = rowsForPath(statuses, pathIds)
  const pickStatus = (id: string, name: string) =>
    void actions.setNamedStatus([id], dropStatus(name, statusRows))
  const scope = new Set([item.container_id, ...pathIds])
  const ownValues = new Set(live(values).map((v) => v.field_def_id))
  // The list's fields in the list's order (the order they were added there).
  const shownDefs = relevantDefs(live(defs), scope, ownValues, usedInList, locations)
  const valueOf = (defId: string) =>
    values.find((v) => v.field_def_id === defId && v.deleted_at === null)?.value
  const desc = item.description_md ?? item.description ?? ''
  const pathRows = pathIds.map((id) => containers.find((c) => c.id === id)).filter((c) => !!c)
  const space = pathRows[0]
  const close = () => setPop(null)
  const range = formatDateRange(item.start_at, item.due_at, now, settings.timeFormat)
  const liveLists = live(lists).sort((a, b) => a.position - b.position)
  const hasSubtasks = all.some((i) => i.parent_item_id === item.id && !i.archived)
  const showSubtasks = hasSubtasks || addingSub

  const moveTo = (id: string) => {
    close()
    const from = item.container_id
    void actions.moveItem(item.id, id).then(() => {
      // The address names the list the task sat in: follow it to the new one.
      if (router.current().locationId === from) {
        router.patch({ locationId: id, viewId: null })
      }
    })
  }
  const copyLink = () => {
    const url = `${location.origin}${location.pathname}${formatRoute({
      dest: 'folders',
      kind: 'list',
      locationId: item.container_id,
      taskId: item.id,
    })}`
    void copyText(url).then((ok) =>
      showToast(ok ? { text: 'Link copied' } : { text: "Couldn't copy the link", tone: 'error' }),
    )
  }
  const addChecklist = () =>
    void store.createChecklist(item.id, 'Checklist').then((id) => setNewList(id))

  return (
    <Modal title={item.name} onClose={onClose} className="task-modal">
      <header className="tp-head">
        <nav className="tp-crumbs" aria-label="Location">
          {pathRows.map((c, i) => {
            const kind = containerKind(
              c,
              containers.some((k) => k.parent_id === c.id),
            )
            const icon =
              i === 0 ? (
                <SpaceAvatar space={c} size={16} />
              ) : kind === 'folder' ? (
                <Folder size={14} />
              ) : (
                <ListChecks size={14} style={{ color: c.color ?? space?.color ?? undefined }} />
              )
            return (
              <span key={c.id} className={`tp-crumb${i === pathRows.length - 1 ? ' cur' : ''}`}>
                {i > 0 && <span className="tp-sep">/</span>}
                {onNavigate ? (
                  <button
                    type="button"
                    className="tp-crumb-btn"
                    title={`Open ${c.name}`}
                    onClick={() => onNavigate(c.id)}
                  >
                    {icon}
                    <span className="tp-crumb-name">{c.name}</span>
                  </button>
                ) : (
                  <span className="tp-crumb-btn">
                    {icon}
                    <span className="tp-crumb-name">{c.name}</span>
                  </span>
                )}
              </span>
            )
          })}
        </nav>
        <IconButton
          ref={moveBtn}
          className="tp-move"
          label="Move task"
          title={withKeys('Move task', 'Shift+M')}
          icon={<FolderInput size={16} />}
          aria-haspopup="dialog"
          aria-expanded={pop === 'move'}
          onClick={() => setPop(pop === 'move' ? null : 'move')}
        />
        <span className="spacer" />
        <IconButton
          ref={menuBtn}
          className="tp-more"
          label="Task actions"
          icon={<Ellipsis size={16} />}
          aria-haspopup="menu"
          aria-expanded={pop === 'menu'}
          onClick={() => setPop(pop === 'menu' ? null : 'menu')}
        />
        <IconButton
          className="tp-close"
          label="Close"
          title="Close (Esc)"
          icon={<X size={16} />}
          onClick={onClose}
        />
      </header>
      {pop === 'menu' && (
        <Menu
          label="Task actions"
          anchor={menuBtn}
          onClose={close}
          items={[
            { label: 'Move to…', onClick: () => setPop('move') },
            { label: 'Change parent…', onClick: () => setPop('parent') },
            {
              label: 'Duplicate',
              onClick: () => void actions.duplicateItem(item.id).then((c) => c && onOpen(c.id)),
            },
            { label: 'Copy link', onClick: copyLink },
            { label: 'Manage fields…', onClick: () => setManaging(true) },
            {
              label: 'Delete',
              danger: true,
              sep: true,
              onClick: () => void actions.deleteItem(item.id).then(onClose),
            },
          ]}
        />
      )}
      {pop === 'move' && (
        <ListPick
          anchor={phone ? menuBtn : moveBtn}
          onBack={phone ? () => setPop('menu') : undefined}
          current={item.container_id}
          onClose={close}
          onPick={moveTo}
        />
      )}
      {pop === 'parent' && (
        <ParentPick
          anchor={menuBtn}
          onBack={phone ? () => setPop('menu') : undefined}
          itemId={item.id}
          onClose={close}
          onPick={(id) => {
            close()
            void actions.setParent(item.id, id)
          }}
        />
      )}
      {managing && (
        <FieldManager containerId={item.container_id} onClose={() => setManaging(false)} />
      )}

      <div className="tp-body">
        {parent && (
          <button type="button" className="tp-parent" onClick={() => onOpen(parent.id)}>
            <span className="tp-parent-of">Subtask of</span>
            <StatusIcon status={parent.status} color={statusColors.colorOf(parent)} size={12} />
            <span className="tp-parent-name">{parent.name}</span>
          </button>
        )}
        <Draft
          wrap
          className="tp-title"
          label="Name"
          value={item.name}
          slash={slash(TASK_IDS)}
          onCommit={(v) => {
            const name = v.replace(/\s*\n\s*/g, ' ').trim()
            if (name) void actions.renameItem(item.id, name)
          }}
        />

        <div className="tp-actions" role="group" aria-label="Actions">
          <span className="tp-status">
            <StatusPicker
              status={item.status}
              rows={statusRows}
              name={statusNameOf(item, statusRows)}
              palette={statusColors.paletteOf(item.container_id)}
              color={statusColors.colorOf(item)}
              open={pop === 'status'}
              onOpenChange={(o) => setPop(o ? 'status' : null)}
              onChange={(_, name) => pickStatus(item.id, name)}
            />
          </span>
          <TimerAction itemId={item.id} />
        </div>

        <div className="tp-props" role="group" aria-label="Properties">
          <Prop label="Dates" wide>
            <button
              ref={dateBtn}
              type="button"
              className="tp-value tp-dates"
              aria-label={`Dates: ${range || 'none'}`}
              aria-haspopup="dialog"
              aria-expanded={pop === 'date'}
              onClick={() => setPop(pop === 'date' ? null : 'date')}
            >
              {range ? (
                <>
                  <span className="tp-range-full">{range}</span>
                  <span className="tp-range-short">{compactRange(range)}</span>
                </>
              ) : (
                <span className="tp-dash">–</span>
              )}
            </button>
            {pop === 'date' && (
              <Popover
                label="Dates"
                anchor={dateBtn}
                placement="beside"
                onClose={close}
                className="tp-date-pop"
              >
                <DateTimeRange
                  label="Dates"
                  now={now}
                  value={{ start: item.start_at, end: item.due_at }}
                  onChange={(v) => void update({ start_at: v.start, due_at: v.end })}
                />
              </Popover>
            )}
          </Prop>
          <div className={`tp-grid${oneCol ? ' one' : ''}`} ref={grid}>
            <Prop label="Tracked">
              <TrackedValue itemId={item.id} />
            </Prop>
            <Prop label="Repeat">
              <RepeatValue
                itemId={item.id}
                open={pop === 'repeat'}
                onOpenChange={(o) => setPop(o ? 'repeat' : null)}
                onOpen={onOpen}
              />
            </Prop>
            {shownDefs.map((d) => (
              <Prop key={d.id} label={d.name}>
                <FieldEditor
                  def={d}
                  value={valueOf(d.id)}
                  trackedMs={trackedMs}
                  onChange={(v) => void store.setFieldValue(item.id, d.id, v)}
                />
              </Prop>
            ))}
          </div>
        </div>

        <div className="tp-main">
          {preview ? (
            <div
              className={`md tp-desc${desc ? '' : ' placeholder'}`}
              role="button"
              tabIndex={0}
              aria-label="Edit description"
              onClick={(e) => {
                const link = (e.target as HTMLElement).closest<HTMLElement>('a')
                if (link?.dataset.task) {
                  e.preventDefault()
                  onOpen(link.dataset.task)
                } else if (!link) setPreview(false)
              }}
              onKeyDown={(e) => e.key === 'Enter' && setPreview(false)}
              dangerouslySetInnerHTML={{
                __html: desc ? renderMarkdown(desc) : '<p>Add a description</p>',
              }}
            />
          ) : (
            <div
              onBlur={(e) => {
                const to = e.relatedTarget
                if (!inSlash(to) && !(to instanceof Node && e.currentTarget.contains(to))) {
                  setPreview(true)
                }
              }}
            >
              <Draft
                multiline
                autoFocus
                label="Description (markdown)"
                className="desc tp-desc-edit"
                placeholder="Add a description"
                value={desc}
                slash={slash(DESC_IDS, { mentions: true, markdown: true })}
                onCommit={(v) => {
                  void update({ description_md: v })
                  setPreview(true)
                }}
              />
            </div>
          )}

          {showSubtasks && (
            <Subtasks
              parent={item}
              statusRows={statusRows}
              onStatus={pickStatus}
              all={all}
              onOpen={(id) => router.openTask(id, true)}
              adding={addingSub}
              onAddingChange={setAddingSub}
              now={now}
              timeFormat={settings.timeFormat}
            />
          )}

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
                <section key={title} className="tp-section" aria-label={title}>
                  <h3 className="tp-h">{title}</h3>
                  <ul className="tp-links">
                    {tasks.map((t) => (
                      <li key={t.id}>
                        <button type="button" className="tp-link-row" onClick={() => onOpen(t.id)}>
                          <StatusIcon status={t.status} color={statusColors.colorOf(t)} size={14} />
                          <span>{t.name}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )
            )
          })}

          {liveLists.length > 0 && (
            <section className="tp-section" aria-label="Checklists">
              <div className="tp-h-row">
                <h3 className="tp-h">Checklists</h3>
                <IconButton
                  label="Add checklist"
                  icon={<Plus size={14} />}
                  onClick={addChecklist}
                />
              </div>
              {liveLists.map((l) => (
                <Checklist
                  key={l.id}
                  id={l.id}
                  name={l.name}
                  items={live(listItems).filter((i) => i.checklist_id === l.id)}
                  focusAdd={l.id === newList}
                />
              ))}
            </section>
          )}

          {live(atts).length > 0 && (
            <section className="tp-section" aria-label="Attachments">
              <h3 className="tp-h">
                <Paperclip size={14} aria-hidden /> Attachments
              </h3>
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

          {(!showSubtasks || liveLists.length === 0) && (
            <div className="tp-addrow">
              {!showSubtasks && (
                <button type="button" className="tp-add" onClick={() => setAddingSub(true)}>
                  <Plus size={14} aria-hidden /> Subtask
                </button>
              )}
              {liveLists.length === 0 && (
                <button type="button" className="tp-add" onClick={addChecklist}>
                  <Plus size={14} aria-hidden /> Checklist
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
