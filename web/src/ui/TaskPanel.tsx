import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { WorkoutSummary } from './WorkoutSummary'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { store } from '../data/store'
import { useSettings } from '../data/settings'
import { useContainers, useIsMobile, useNow, useStatusColors } from '../app'
import { containerKind, containerPath } from '../lib/tree'
import { rowsForPath } from '../lib/status'
import { statusNameOf } from '../lib/views'
import { dropStatus } from '../lib/listDnd'
import { relevantDefs } from '../lib/fields'
import { linksOf } from '../lib/links'
import { renderMarkdown } from '../lib/markdown'
import { formatDateRange } from '../lib/dates'
import { compactRange } from '../lib/taskModal'
import { toggleTaskTimer } from '../lib/timerShortcuts'
import type { FieldDef, FieldValue, Item } from '../lib/types'
import { Checklist } from './Checklist'
import { Draft } from './Draft'
import { inSlash, type SlashConfig } from './SlashField'
import { makeActions } from '../data/actions'
import type { SlashId } from '../lib/slash'
import { FieldEditor } from './FieldEditor'
import { Modal } from './Modal'
import { RecurIcon } from './RecurrenceEditor'
import { TaskRoutine } from './RoutineDialogs'
import { DatesBody } from './DatePicker'
import { ListPick, ParentPick, noteRecentList } from './SlashPickers'
import { StatusPicker } from './StatusPicker'
import { Subtasks } from './Subtasks'
import { useTrackedMs } from './TaskTimer'
import { TrackTimeValue } from './TrackTimePopover'
import { FieldsPanel } from './FieldsPanel'
import { fieldAuto } from '../data/fieldAuto'
import { IconButton, Menu, Popover, showToast } from './controls'
import { withKeys } from '../lib/touch'
import { formatRoute, router } from '../lib/route'
import { copyText } from '../lib/copy'
import { SpaceAvatar } from './Sidebar'
import { Ellipsis, Folder, FolderInput, ListChecks, Paperclip, Plus, StatusIcon, X } from './icons'

type Pop = 'status' | 'date' | 'move' | 'menu' | 'parent' | null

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

/**
 * The custom field rows. Their values have their own light query, and a picked value shows at
 * once: on a parent with hundreds of subtasks the whole modal takes over half a second to render.
 */
function FieldProps({
  item,
  defs,
  values,
  trackedMs,
}: {
  item: Item
  defs: FieldDef[]
  values: FieldValue[]
  trackedMs: number
}) {
  const itemId = item.id
  const liveValues = useLiveQuery(
    () => db.field_values.where('item_id').equals(itemId).toArray(),
    [itemId],
  )
  // A picked value shows until the light query has caught up with the write.
  const [picked, setPicked] = useState<Map<string, { v: unknown; stored: boolean }>>(new Map())
  const pick = (defId: string, v: unknown) => {
    setPicked((m) => new Map(m).set(defId, { v, stored: false }))
    const drop = () =>
      setPicked((m) => {
        const next = new Map(m)
        if (m.get(defId)?.v === v) next.delete(defId)
        return next
      })
    void fieldAuto.setFieldByHand(itemId, defId, v).finally(() => {
      setPicked((m) => {
        const cur = m.get(defId)
        return cur?.v === v ? new Map(m).set(defId, { v, stored: true }) : m
      })
      // In case the query had already caught up before the write resolved.
      setTimeout(drop, 2000)
    })
  }
  useEffect(() => {
    setPicked((m) => {
      if (![...m.values()].some((p) => p.stored)) return m
      return new Map([...m].filter(([, p]) => !p.stored))
    })
  }, [liveValues])
  const valueOf = (defId: string) =>
    picked.has(defId)
      ? picked.get(defId)!.v
      : (liveValues ?? values).find((v) => v.field_def_id === defId && v.deleted_at === null)?.value
  return defs.map((d) => (
    <Prop key={d.id} label={d.name}>
      <FieldEditor
        def={d}
        value={valueOf(d.id)}
        trackedMs={trackedMs}
        task={item}
        onChange={(v) => pick(d.id, v)}
      />
    </Prop>
  ))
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
  const [descError, setDescError] = useState<string | null>(null)
  const [descDraft, setDescDraft] = useState<string | null>(null)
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

  // While the task loads, its scrim is already there: opening from search never shows the bare
  // page between the search sheet and the task (design-r8 C1).
  if (data === undefined) return <div className="overlay" aria-hidden />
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
        <div className="tp-head-lines">
          <div className="tp-head-line">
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
                  <span
                    key={c.id}
                    className={`tp-crumb${!parent && i === pathRows.length - 1 ? ' cur' : ''}`}
                  >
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
              {parent && (
                <span className="tp-crumb cur">
                  <span className="tp-sep">/</span>
                  <button
                    type="button"
                    className="tp-crumb-btn"
                    title={`Open ${parent.name}`}
                    onClick={() => onOpen(parent.id)}
                  >
                    <StatusIcon
                      status={parent.status}
                      color={statusColors.colorOf(parent)}
                      size={14}
                    />
                    <span className="tp-crumb-name">{parent.name}</span>
                  </button>
                </span>
              )}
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
          </div>
        </div>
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
        <FieldsPanel containerId={item.container_id} onClose={() => setManaging(false)} />
      )}

      <div className="tp-body">
        <div className="tp-title-row">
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
        </div>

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
                  <RecurIcon itemId={item.id} format={settings.timeFormat} />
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
                <DatesBody
                  now={now}
                  value={{
                    start_at: item.start_at,
                    due_at: item.due_at,
                    start_has_time: item.start_has_time,
                    due_has_time: item.due_has_time,
                    clickup_id: item.clickup_id,
                  }}
                  onChange={(v) => void update(v)}
                  onClose={close}
                  recurItemId={item.id}
                />
              </Popover>
            )}
          </Prop>
          <TaskRoutine itemId={item.id} onOpenTask={onOpen} />
          <div className={`tp-grid${oneCol ? ' one' : ''}`} ref={grid}>
            <Prop label="Track time">
              <TrackTimeValue itemId={item.id} />
            </Prop>
            <FieldProps item={item} defs={shownDefs} values={values} trackedMs={trackedMs} />
          </div>
        </div>

        <div className="tp-main">
          <WorkoutSummary itemId={itemId} />
          <section className="tp-desc-sec" aria-label="Description">
            <h3 className="tp-desc-label">Description</h3>
            {preview ? (
              <div
                className={`md tp-desc${desc ? '' : ' placeholder'}`}
                role="button"
                tabIndex={0}
                aria-label={desc ? 'Edit description' : 'Add description'}
                onClick={(e) => {
                  const link = (e.target as HTMLElement).closest<HTMLElement>('a')
                  if (link?.dataset.task) {
                    e.preventDefault()
                    onOpen(link.dataset.task)
                  } else if (!link) setPreview(false)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.target === e.currentTarget) {
                    e.preventDefault()
                    setPreview(false)
                  }
                }}
                dangerouslySetInnerHTML={{
                  __html: desc ? renderMarkdown(desc) : '<p>Add description…</p>',
                }}
              />
            ) : (
              <div
                className="tp-desc-wrap"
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
                  placeholder="Add description…"
                  value={descDraft ?? desc}
                  slash={slash(DESC_IDS, { mentions: true, markdown: true })}
                  onCancel={() => setPreview(true)}
                  onCommit={(v) => {
                    setDescError(null)
                    update({ description_md: v }).then(
                      () => {
                        setDescDraft(null)
                        setPreview(true)
                      },
                      (err: unknown) => {
                        // Keep the text: the edit stays open with a retry.
                        setDescDraft(v)
                        setDescError(err instanceof Error ? err.message : String(err))
                        setPreview(false)
                      },
                    )
                  }}
                />
                {descError && (
                  <p className="tp-desc-fail" role="alert">
                    Couldn’t save: {descError}{' '}
                    <button
                      type="button"
                      className="link"
                      onClick={() => {
                        const v = descDraft ?? desc
                        setDescError(null)
                        void update({ description_md: v }).then(() => {
                          setDescDraft(null)
                          setPreview(true)
                        })
                      }}
                    >
                      Retry
                    </button>
                  </p>
                )}
              </div>
            )}
          </section>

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

          {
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
              <button type="button" className="tp-add" onClick={() => setManaging(true)}>
                <Plus size={14} aria-hidden /> Field
              </button>
            </div>
          }
        </div>
      </div>
    </Modal>
  )
}
