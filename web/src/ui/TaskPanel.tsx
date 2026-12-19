import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { store } from '../data/store'
import { useSettings } from '../data/settings'
import { useContainers, useNow, usePersisted, useStatusColors } from '../app'
import { containerKind, containerPath } from '../lib/tree'
import { rowsForPath } from '../lib/status'
import { statusNameOf } from '../lib/views'
import { dropStatus } from '../lib/listDnd'
import { relevantDefs } from '../lib/fields'
import { linksOf } from '../lib/links'
import { renderMarkdown } from '../lib/markdown'
import { toggleTaskTimer } from '../lib/timerShortcuts'
import type { Item } from '../lib/types'
import { Checklist } from './Checklist'
import { AddLine } from './AddLine'
import { DatePicker } from './DatePicker'
import { Draft } from './Draft'
import { inSlash, type SlashConfig } from './SlashField'
import { makeActions } from '../data/actions'
import type { SlashId } from '../lib/slash'
import { FieldEditor } from './FieldEditor'
import { FieldManager } from './FieldManager'
import { Modal } from './Modal'
import { openReminders } from './ReminderDialog'
import { Popover } from './Popover'
import { RecurrenceEditor } from './RecurrenceEditor'
import { SeriesSection, SeriesSuggestionRow } from './SeriesSuggestion'
import { ListPick, ParentPick, noteRecentList } from './SlashPickers'
import { tracking } from '../data/tracking'
import { StatusPicker } from './StatusPicker'
import { Subtasks } from './Subtasks'
import { TimeEntries, TrackTime } from './TimeEntries'
import { withKeys } from '../lib/touch'
import { formatRoute, router } from '../lib/route'
import { copyText } from '../lib/copy'
import { SpaceAvatar } from './Sidebar'
import {
  Bell,
  Calendar,
  Caret,
  ChevronDown,
  ChevronUp,
  CircleDot,
  Copy,
  Ellipsis,
  Folder,
  FolderInput,
  ListChecks,
  Paperclip,
  Link,
  Plus,
  Repeat,
  SquareCheckBig,
  StatusIcon,
  SubtaskIcon,
  Timer,
  Trash2,
  X,
} from './icons'

type Pop = 'status' | 'date' | 'track' | 'move' | 'menu' | 'parent' | null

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
 * The task view: a ~720px modal on desktop, a full-screen sheet with a sticky header on phones.
 * One column: parent link, title, Status / Dates / Track time, fields, description, subtasks,
 * checklists and time entries.
 */
export function TaskPanel({ itemId, onClose, onOpen, onNavigate }: Props) {
  const containers = live(useContainers())
  const statusColors = useStatusColors()
  const settings = useSettings()
  const [pop, setPop] = useState<Pop>(null)
  const [addingSub, setAddingSub] = useState(false)
  const [newList, setNewList] = useState<string | null>(null)
  const [preview, setPreview] = useState(true)
  const [fieldsOpen, setFieldsOpen] = usePersisted('block.panel.fieldsOpen', true)
  const [managing, setManaging] = useState(false)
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
  const series = useLiveQuery(() => tracking.recurrenceOf(itemId), [itemId])
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null)
  const listId = data?.item.container_id
  useEffect(() => {
    if (listId) noteRecentList(listId)
  }, [listId])
  // Re-render each minute so "Today" and relative dates stay right while the view is open.
  const now = useNow(60_000)

  const item = data?.item
  const all = data?.all
  // Prev/next walk the task's siblings (same list and parent) in list order.
  const neighbours = useMemo(() => {
    if (!item || !all) return { prev: null as Item | null, next: null as Item | null }
    const sibs = all
      .filter(
        (i) =>
          i.container_id === item.container_id &&
          i.parent_item_id === item.parent_item_id &&
          !i.archived,
      )
      .sort((a, b) => a.position - b.position)
    const at = sibs.findIndex((i) => i.id === item.id)
    return { prev: at > 0 ? sibs[at - 1]! : null, next: sibs[at + 1] ?? null }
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
  }, [item, neighbours, onOpen])

  if (data === undefined) return null
  if (data === null || !item || !all) {
    return (
      <Modal title="Task" onClose={onClose}>
        <p className="pad">This task no longer exists.</p>
      </Modal>
    )
  }
  const { lists, listItems, defs, values, atts, usedInList, locations, deps, statuses } = data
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
  const myDefs = relevantDefs(live(defs), scope, ownValues, usedInList, locations)
  const valueOf = (defId: string) =>
    values.find((v) => v.field_def_id === defId && v.deleted_at === null)?.value
  const shownDefs = [...myDefs].sort((a, b) => a.name.localeCompare(b.name))
  const desc = item.description_md ?? item.description ?? ''
  const pathRows = pathIds.map((id) => containers.find((c) => c.id === id)).filter((c) => !!c)
  const space = pathRows[0]
  const pick = (p: Exclude<Pop, null>) => ({
    open: pop === p,
    onOpenChange: (o: boolean) => setPop(o ? p : null),
  })
  const close = () => setPop(null)

  const prop = (icon: ReactNode, name: string, body: ReactNode) => (
    <div className="tp-prop">
      <span className="tp-label">
        {icon}
        {name}
      </span>
      <span className="tp-val">{body}</span>
    </div>
  )
  const menuRow = (icon: ReactNode, label: string, run: () => void, danger = false) => (
    <button
      type="button"
      role="menuitem"
      className={`pop-row${danger ? ' red' : ''}`}
      onClick={run}
    >
      {icon}
      {label}
    </button>
  )

  return (
    <Modal title={item.name} onClose={onClose} className="task-modal">
      <header className="tp-head">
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
          <span className="tp-anchor">
            <button
              className="hbtn"
              aria-label="Move task"
              aria-haspopup="dialog"
              aria-expanded={pop === 'move'}
              title={withKeys('Move task', 'Shift+M')}
              onClick={() => setPop(pop === 'move' ? null : 'move')}
            >
              <FolderInput size={15} />
            </button>
            {pop === 'move' && (
              <ListPick
                current={item.container_id}
                onClose={close}
                onPick={(id) => {
                  close()
                  const from = item.container_id
                  void actions.moveItem(item.id, id).then(() => {
                    // The address names the list the task sat in: follow it to the new one.
                    if (router.current().locationId === from) {
                      router.patch({ locationId: id, viewId: null })
                    }
                  })
                }}
              />
            )}
          </span>
        </nav>
        <span className="tp-anchor">
          <button
            className="hbtn"
            aria-label="Task actions"
            aria-haspopup="menu"
            aria-expanded={pop === 'menu'}
            onClick={() => setPop(pop === 'menu' ? null : 'menu')}
          >
            <Ellipsis size={16} />
          </button>
          {pop === 'menu' && (
            <Popover label="Task actions" className="tp-menu" onClose={close}>
              <div role="menu">
                {menuRow(
                  <Link size={15} />,
                  copied === 'ok' ? 'Copied!' : copied === 'failed' ? "Couldn't copy" : 'Copy link',
                  () => {
                    const url = `${location.origin}${location.pathname}${formatRoute({
                      dest: 'folders',
                      kind: 'list',
                      locationId: item.container_id,
                      taskId: item.id,
                    })}`
                    void copyText(url).then((ok) => {
                      setCopied(ok ? 'ok' : 'failed')
                      setTimeout(() => {
                        setCopied(null)
                        close()
                      }, 900)
                    })
                  },
                )}
                {menuRow(<Bell size={15} />, 'Remind me…', () => {
                  close()
                  openReminders(item.id)
                })}
                {menuRow(<FolderInput size={15} />, 'Move to…', () => setPop('move'))}
                {menuRow(<SubtaskIcon size={15} />, 'Change parent…', () => setPop('parent'))}
                {menuRow(<Copy size={15} />, 'Duplicate', () => {
                  close()
                  void actions.duplicateItem(item.id).then((c) => c && onOpen(c.id))
                })}
                {menuRow(
                  <Trash2 size={15} />,
                  'Delete',
                  () => {
                    close()
                    void actions.deleteItem(item.id).then(onClose)
                  },
                  true,
                )}
              </div>
            </Popover>
          )}
          {pop === 'parent' && (
            <ParentPick
              itemId={item.id}
              onClose={close}
              onPick={(id) => {
                close()
                void actions.setParent(item.id, id)
              }}
            />
          )}
        </span>
        <button className="hbtn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          <X size={18} />
        </button>
      </header>

      <div className="tp-body">
        {parent && (
          <button className="tp-parent" onClick={() => onOpen(parent.id)}>
            <span className="muted">Subtask of</span>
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

        <div className="tp-props">
          {prop(
            <CircleDot size={14} />,
            'Status',
            <StatusPicker
              status={item.status}
              rows={statusRows}
              name={statusNameOf(item, statusRows)}
              palette={statusColors.paletteOf(item.container_id)}
              color={statusColors.colorOf(item)}
              {...pick('status')}
              onChange={(_, name) => pickStatus(item.id, name)}
            />,
          )}
          {prop(
            <Calendar size={14} />,
            'Dates',
            <>
              <DatePicker
                value={{ start_at: item.start_at, due_at: item.due_at }}
                now={now}
                timeFormat={settings.timeFormat}
                weekStart={settings.weekStart}
                {...pick('date')}
                onChange={(p) => void update(p)}
                recurrence={(done) => <RecurrenceEditor itemId={item.id} onDone={done} />}
                extra={<SeriesSuggestionRow itemId={item.id} />}
              />
              {series && (
                <span className="tp-repeat" title="Repeats" aria-label="Repeats">
                  <Repeat size={14} />
                </span>
              )}
            </>,
          )}
          {prop(
            <Timer size={14} />,
            'Track time',
            <TrackTime itemId={item.id} {...pick('track')} />,
          )}
        </div>

        <SeriesSection itemId={item.id} onOpen={onOpen} />

        <section className="tp-section" aria-label="Fields">
          <div className="tp-section-head">
            <button
              className="tp-toggle"
              aria-expanded={fieldsOpen}
              onClick={() => setFieldsOpen(!fieldsOpen)}
            >
              <Caret open={fieldsOpen} size={8} />
              <h3>Fields</h3>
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
            <div className="tp-fields">
              {shownDefs.map((d) => (
                <FieldEditor
                  key={d.id}
                  def={d}
                  value={valueOf(d.id)}
                  onChange={(v) => void store.setFieldValue(item.id, d.id, v)}
                />
              ))}
              {shownDefs.length === 0 && <p className="tp-none">No fields on this list.</p>}
            </div>
          )}
        </section>
        {managing && (
          <FieldManager containerId={item.container_id} onClose={() => setManaging(false)} />
        )}

        <section className="tp-section" aria-label="Description">
          <div className="tp-section-head">
            <h3>Description</h3>
          </div>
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
                __html: desc ? renderMarkdown(desc) : '<p>Add description</p>',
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
                className="desc"
                placeholder="Write in markdown, / for commands, @@ for tasks"
                value={desc}
                slash={slash(DESC_IDS, { mentions: true, markdown: true })}
                onCommit={(v) => {
                  void update({ description_md: v })
                  setPreview(true)
                }}
              />
            </div>
          )}
        </section>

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
                <div className="tp-section-head">
                  <h3>{title}</h3>
                </div>
                <ul>
                  {tasks.map((t) => (
                    <li key={t.id}>
                      <button className="tp-link-row" onClick={() => onOpen(t.id)}>
                        <StatusIcon status={t.status} color={statusColors.colorOf(t)} size={13} />
                        <span>{t.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )
          )
        })}

        <section className="tp-section" aria-label="Checklists">
          {live(lists).length > 0 && (
            <div className="tp-section-head">
              <h3>Checklists</h3>
            </div>
          )}
          {live(lists)
            .sort((a, b) => a.position - b.position)
            .map((l) => (
              <Checklist
                key={l.id}
                id={l.id}
                name={l.name}
                items={live(listItems).filter((i) => i.checklist_id === l.id)}
                focusAdd={l.id === newList}
              />
            ))}
          <AddLine
            label="Create checklist"
            button="Add checklist"
            icon={<SquareCheckBig size={14} />}
            onAdd={(n) => store.createChecklist(item.id, n).then(setNewList)}
          />
        </section>

        <TimeEntries itemId={item.id} />

        {live(atts).length > 0 && (
          <section className="tp-section" aria-label="Attachments">
            <div className="tp-section-head">
              <h3>
                <Paperclip size={14} /> Attachments
              </h3>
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
      </div>
    </Modal>
  )
}
