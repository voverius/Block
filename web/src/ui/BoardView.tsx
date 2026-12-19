import { useEffect, useMemo, useRef, useState } from 'react'
import { useEntries, useNow, usePersisted, useStatusColors } from '../app'
import { useSettings } from '../data/settings'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { PendingChips, usePending } from './PendingChips'
import { SlashField, inSlash, type SlashConfig } from './SlashField'
import { dropDownSelection, encodeDropDown } from '../lib/fields'
import { isComplete, kindOf } from '../lib/listFilter'
import { isClosed, mapStatus, statusPillColor } from '../lib/status'
import { dropStatus, endPosition, planBoardDrop } from '../lib/listDnd'
import { toggleIn } from '../lib/persist'
import { setFilters, setGrouping, setOptions, setShowClosed, setSorting } from '../lib/viewEdit'
import {
  buildGroups,
  groupChoices,
  locationStatuses,
  sortChoices,
  statusNameOf,
  type Group,
} from '../lib/views'
import type { ViewProps } from './LocationView'
import { DragGhost, usePointerDrag } from './pointerDrag'
import {
  Anchored,
  CustomizePopover,
  FilterBuilder,
  FilterChips,
  GroupByPopover,
  SortPopover,
  StatusMenu,
} from './ListControls'
import { useViewSettings } from './viewSettings'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Caret,
  CircleCheck,
  Filter,
  Layers,
  Plus,
  Search,
  SlidersHorizontal,
  StatusIcon,
  SubtaskIcon,
  X,
} from './icons'

type Over = { lane: string; card: string | null; zone: 'before' | 'after' } | null

const actions = makeActions(store)

/**
 * A board view: one lane per status (or per option of a drop down field) with a card for each
 * task. Cards drag between lanes (the status or option changes) and within a lane (the order
 * changes). It shares the list's sort, filter, search and options. Phones show one lane at a time.
 */
export function BoardView({
  view,
  rows,
  byId,
  names,
  selected,
  listId,
  scope,
  statusRows,
  onOpen,
}: ViewProps) {
  const entries = useEntries()
  const cfg = useSettings()
  const statusColors = useStatusColors()
  const now = useNow(60_000, true)
  const { raw, save, effective, data, chooser, fields } = useViewSettings(
    view,
    rows,
    entries,
    now,
    scope,
  )
  const showClosed = effective.filters.showClosed
  const [adding, setAdding] = useState<string | null>(null)
  const [name, setName] = useState('')
  const { pending, apply, clear, set: setPending } = usePending()
  const [search, setSearch] = useState('')
  const [searching, setSearching] = useState(false)
  const [open, setOpen] = useState<'group' | 'sort' | 'filter' | 'custom' | null>(null)
  const [folded, setFolded] = usePersisted<string[]>(`block.bc.${view.id}`, [])
  const [statusFor, setStatusFor] = useState<{ id: string; rect: DOMRect } | null>(null)

  // Lanes: by status, or by a drop down field; any other saved grouping shows statuses.
  const groupOptions = groupChoices(chooser).filter(
    (g) =>
      g.field === 'status' ||
      chooser.some((c) => c.field === g.field && c.def?.type === 'drop_down'),
  )
  const laneField = groupOptions.some((g) => g.field === effective.grouping.field)
    ? effective.grouping.field
    : 'status'
  const laneDef = laneField.startsWith('cf:') ? data.defs.get(laneField.slice(3)) : undefined
  const byStatus = laneField === 'status'
  const closedName = (n: string | null) => isClosed(dropStatus(n ?? '', statusRows).status)
  const columns = useMemo(
    () =>
      buildGroups(rows, {
        view: {
          ...effective,
          grouping: { field: laneField, dir: effective.grouping.dir, collapsed: [] },
          // A board shows every status lane, like ClickUp, unless filters narrow it.
          showEmptyStatuses: !effective.filters.fields.length,
        },
        data,
        statusRows,
        showClosed,
        search,
        filtersOn: true,
        now,
        weekStart: cfg.weekStart,
        emptyGroups: true,
      }).filter((g) => !byStatus || showClosed || !closedName(g.statusName)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, effective, laneField, data, statusRows, showClosed, search, now, cfg.weekStart],
  )

  const nameOf = (i: {
    status: ViewProps['rows'][number]['status']
    source_status: string | null
  }) => statusNameOf(i, statusRows)
  const laneValue = (id: string) =>
    laneDef ? (dropDownSelection(laneDef, data.values.get(`${id}|${laneDef.id}`))?.id ?? '') : ''

  // Drag and drop: lanes carry data-lane, cards data-card.
  const [over, setOverState] = useState<Over>(null)
  const overRef = useRef<Over>(null)
  const setOver = (o: Over) => {
    if (JSON.stringify(o) === JSON.stringify(overRef.current)) return
    overRef.current = o
    setOverState(o)
  }
  const rootRef = useRef<HTMLDivElement>(null)
  const { drag, source } = usePointerDrag({
    onMove: (id, x, y) => {
      const el = document.elementFromPoint(x, y)
      const lane = el && rootRef.current?.contains(el) && el.closest<HTMLElement>('[data-lane]')
      if (!lane) return setOver(null)
      const card = el.closest<HTMLElement>('[data-card]')
      const r = card?.getBoundingClientRect()
      setOver({
        lane: lane.dataset.lane!,
        card: card && card.dataset.card !== id ? card.dataset.card! : null,
        zone: r && y > r.top + r.height / 2 ? 'after' : 'before',
      })
    },
    onDrop: (id) => {
      const o = overRef.current
      setOver(null)
      const lane = o && columns.find((g) => g.key === o.lane)
      const moving = byId.get(id)
      if (!o || !lane || !moving) return
      const target = o.card ? { id: o.card, zone: o.zone } : null
      const order = {
        status: byStatus ? lane.label : nameOf(moving),
        order: lane.roots.map((n) => n.item.id),
      }
      const plan = planBoardDrop(rows, id, order, target, nameOf)
      if (plan) {
        const to = plan.status ? dropStatus(plan.status, statusRows) : null
        void actions.dropTask(id, plan.patch, to)
      }
      if (laneDef && laneValue(id) !== lane.key) {
        void actions.setField(id, laneDef.id, lane.key ? encodeDropDown(laneDef, lane.key) : null)
      }
    },
    onCancel: () => setOver(null),
  })

  // Phones: one lane per screen; the indicator names it and jumps between lanes.
  const scrollRef = useRef<HTMLDivElement>(null)
  const [lane, setLane] = useState(0)
  const laneStep = () => {
    const el = scrollRef.current
    const first = el?.querySelector<HTMLElement>('.bd-col')
    return first ? first.offsetWidth + parseFloat(getComputedStyle(el!).columnGap || '0') : 1
  }
  const onLaneScroll = () => {
    const el = scrollRef.current
    if (el) setLane(Math.round(el.scrollLeft / laneStep()))
  }
  const goLane = (n: number) =>
    scrollRef.current?.scrollTo({ left: n * laneStep(), behavior: 'smooth' })
  const lanesRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const bar = lanesRef.current
    const on = bar?.querySelector<HTMLElement>('.on')
    if (!bar || !on) return
    const left = on.getBoundingClientRect().left - bar.getBoundingClientRect().left
    bar.scrollTo({ left: bar.scrollLeft + left - 12, behavior: 'smooth' })
  }, [lane])

  const color = (g: Group) =>
    byStatus
      ? (statusRows.find((r) => r.name.trim().toLowerCase() === g.key)?.color ??
        statusPillColor(dropStatus(g.label, statusRows).status))
      : (g.color ?? '#87909e')
  const glyph = (g: Group) => dropStatus(g.label, statusRows).status

  const statusChoices = locationStatuses(statusRows).map((r) => {
    const st = mapStatus(r.name, r.type)
    return {
      name: r.name,
      color: r.color ?? statusColors.paletteOf(selected)[st] ?? statusPillColor(st),
      status: st,
      closed: isClosed(st),
    }
  })
  const statusInfo = (n: string) =>
    statusChoices.find((c) => c.name.toLowerCase() === n.toLowerCase())

  const submit = (g: Group) => {
    const n = name.trim()
    const where = pending.containerId ?? listId
    if (!n || !where) return
    const into = byStatus ? dropStatus(g.label, statusRows) : null
    const status = pending.status ?? into?.status
    void actions
      .createTaskWith(where, n, { ...pending, status, containerId: where }, undefined, true)
      .then(async (it) => {
        if (into?.source_status && !pending.status) {
          await store.update('items', it.id, { source_status: into.source_status })
        }
        const end = endPosition(rows, where, it.position)
        if (end !== it.position) await store.update('items', it.id, { position: end })
        if (laneDef && g.key) {
          await actions.setField(it.id, laneDef.id, encodeDropDown(laneDef, g.key))
        }
      })
    setName('')
    clear()
  }
  const hasPending = Object.values(pending).some((v) => v !== undefined)
  const addSlash: SlashConfig = {
    ids: ['move', 'status', 'due', 'start', 'today', 'closed'],
    dates: { start_at: pending.start_at ?? null, due_at: pending.due_at ?? null },
    onApply: apply,
  }
  const filters = effective.filters.fields
  const activeFilters = filters.filter((f) => isComplete(f, kindOf(f.field, data))).length
  const sorted = effective.sorting.length > 0
  const sortFields = sortChoices(chooser)
  const toggle = (k: typeof open) => setOpen(open === k ? null : k)
  const close = () => setOpen(null)
  const groupLabel = groupOptions.find((g) => g.field === laneField)?.label ?? 'Status'

  return (
    <div className={`board-view${drag ? ' dragging' : ''}`} ref={rootRef}>
      <div className="lv-toolbar">
        <span className="lv-anchor">
          <button
            className="lv-chip on"
            aria-expanded={open === 'group'}
            title="Group by"
            onClick={() => toggle('group')}
          >
            <Layers size={13} /> {groupLabel}
            {effective.grouping.dir === -1 && <ArrowDown size={12} />}
          </button>
          {open === 'group' && (
            <GroupByPopover
              field={laneField}
              dir={effective.grouping.dir}
              options={groupOptions}
              onChange={(f, dir) => save(setGrouping(raw, f, dir))}
              onClose={close}
            />
          )}
        </span>
        <span className="lv-anchor">
          <button
            className={`lv-chip${activeFilters ? ' on' : ''}`}
            aria-expanded={open === 'filter'}
            aria-label={activeFilters ? `Filters, ${activeFilters} active` : 'Filters'}
            onClick={() => toggle('filter')}
          >
            <Filter size={13} /> Filter
            {activeFilters > 0 && <span className="lv-count">{activeFilters}</span>}
          </button>
          {open === 'filter' && (
            <FilterBuilder
              filters={filters}
              fields={fields}
              statusRows={locationStatuses(statusRows)}
              onChange={(f) => save(setFilters(raw, f))}
              onClose={close}
            />
          )}
        </span>
        <span className="lv-anchor">
          <button
            className={`lv-chip${sorted ? ' on' : ''}`}
            aria-expanded={open === 'sort'}
            aria-label="Sort"
            onClick={() => toggle('sort')}
          >
            <ArrowUpDown size={13} />
            {sorted
              ? (sortFields.find((x) => x.field === effective.sorting[0]!.field)?.label ?? 'Sort')
              : 'Sort'}
            {sorted &&
              (effective.sorting[0]!.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
          </button>
          {open === 'sort' && (
            <SortPopover
              sorting={effective.sorting}
              options={sortFields}
              onChange={(next) => save(setSorting(raw, next))}
              onClose={close}
            />
          )}
        </span>
        <span className="spacer" />
        {searching ? (
          <span className="lv-search">
            <Search size={14} />
            <input
              autoFocus
              aria-label="Search tasks"
              placeholder="Search tasks"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearch('')
                  setSearching(false)
                }
              }}
            />
            <button
              className="tbtn icon"
              aria-label="Clear search"
              onClick={() => {
                setSearch('')
                setSearching(false)
              }}
            >
              <X size={14} />
            </button>
          </span>
        ) : (
          <button
            className="tbtn icon"
            aria-label="Search tasks"
            title="Search tasks"
            onClick={() => setSearching(true)}
          >
            <Search size={16} />
          </button>
        )}
        <span className="lv-anchor">
          <button
            className={`tbtn icon${open === 'custom' ? ' on' : ''}`}
            aria-label="Customize view"
            title="Customize view"
            aria-expanded={open === 'custom'}
            onClick={() => toggle('custom')}
          >
            <SlidersHorizontal size={16} />
          </button>
          {open === 'custom' && (
            <CustomizePopover
              board
              options={{
                showSubtasks: 3,
                showClosedSubtasks: effective.showClosedSubtasks,
                showEmptyStatuses: effective.showEmptyStatuses,
                showTaskLocations: effective.showTaskLocations,
                showParentNames: effective.showParentNames,
              }}
              onChange={(patch) => save(setOptions(raw, patch))}
              onClose={close}
            />
          )}
        </span>
        <button
          className={`tbtn icon${showClosed ? ' on' : ''}`}
          aria-pressed={showClosed}
          aria-label="Show closed tasks"
          title={showClosed ? 'Hide closed tasks' : 'Show closed tasks'}
          onClick={() => save(setShowClosed(raw, !showClosed))}
        >
          <CircleCheck size={16} />
        </button>
        {listId && columns[0] && (
          <button
            className="lv-newtask"
            onClick={() => {
              setFolded(folded.filter((k) => k !== columns[0]!.key))
              setAdding(columns[0]!.key)
              setName('')
              clear()
            }}
          >
            <Plus size={14} /> <span>Task</span>
          </button>
        )}
      </div>
      <FilterChips
        filters={filters}
        fields={fields}
        onRemove={(i) =>
          save(
            setFilters(
              raw,
              filters.filter((_, n) => n !== i),
            ),
          )
        }
        onOpen={() => setOpen('filter')}
      />
      {columns.length > 1 && (
        <div className="bd-lanes" role="tablist" aria-label="Lanes" ref={lanesRef}>
          {columns.map((g, n) => (
            <button
              key={g.key}
              role="tab"
              aria-selected={n === lane}
              className={n === lane ? 'on' : ''}
              onClick={() => goLane(n)}
            >
              <span className="bd-lane-dot" style={{ background: color(g) }} />
              {g.label}
              <span className="lv-gcount">{g.roots.length}</span>
            </button>
          ))}
        </div>
      )}
      <div className="bd-scroll" ref={scrollRef} onScroll={onLaneScroll}>
        {columns.map((g) => {
          const c = color(g)
          const target = over?.lane === g.key
          const isFolded = folded.includes(g.key)
          if (isFolded) {
            return (
              <section
                key={g.key}
                className={`bd-col bd-folded${target ? ' drop' : ''}`}
                aria-label={g.label}
                data-lane={g.key}
              >
                <button
                  className="bd-unfold"
                  style={{ borderTopColor: c }}
                  aria-label={`Expand ${g.label}`}
                  onClick={() => setFolded(toggleIn(folded, g.key))}
                >
                  <Caret open={false} size={9} />
                  {byStatus && <StatusIcon status={glyph(g)} color={c} size={13} />}
                  <span className="bd-title">{g.label}</span>
                  <span className="lv-gcount">{g.roots.length}</span>
                </button>
              </section>
            )
          }
          return (
            <section
              key={g.key}
              className={`bd-col${target ? ' drop' : ''}`}
              aria-label={g.label}
              data-lane={g.key}
            >
              <header className="bd-head" style={{ borderTopColor: c }}>
                {byStatus ? (
                  <StatusIcon status={glyph(g)} color={c} size={13} />
                ) : (
                  <span className="bd-lane-dot" style={{ background: c }} />
                )}
                <span className="bd-title">{g.label}</span>
                <span className="lv-gcount">{g.roots.length}</span>
                <span className="spacer" />
                <button
                  className="lv-gadd bd-fold"
                  aria-label={`Collapse ${g.label}`}
                  title="Collapse"
                  onClick={() => setFolded(toggleIn(folded, g.key))}
                >
                  <Caret open size={9} />
                </button>
                {listId && (!byStatus || !closedName(g.statusName)) && (
                  <button
                    className="lv-gadd"
                    aria-label={`Add task to ${g.label}`}
                    onClick={() => {
                      setAdding(g.key)
                      setName('')
                      clear()
                    }}
                  >
                    <Plus size={14} />
                  </button>
                )}
              </header>
              <div className="bd-cards">
                {g.roots.map((n) => {
                  const i = n.item
                  const parent = i.parent_item_id ? byId.get(i.parent_item_id) : undefined
                  const mark = target && over?.card === i.id ? ` drop-${over.zone}` : ''
                  const st = nameOf(i)
                  const info = statusInfo(st)
                  return (
                    <div
                      key={i.id}
                      role="button"
                      tabIndex={0}
                      aria-label={i.name}
                      className={`bd-card${drag?.id === i.id ? ' dragging' : ''}${mark}`}
                      data-card={i.id}
                      {...source(i.id, i.name)}
                      onClick={(e) => {
                        if ((e.target as Element).closest('.bd-status, .pop')) return
                        onOpen(i.id)
                      }}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault()
                          onOpen(i.id)
                        }
                      }}
                    >
                      {parent && (
                        <span className="bd-parent">
                          <SubtaskIcon size={11} />
                          <span className="bd-pn">{parent.name}</span>
                        </span>
                      )}
                      <span className="bd-line">
                        <span className="lv-anchor bd-status">
                          <button
                            className="lv-status"
                            aria-label={`Status of ${i.name}: ${st}`}
                            onClick={(e) =>
                              setStatusFor(
                                statusFor?.id === i.id
                                  ? null
                                  : { id: i.id, rect: e.currentTarget.getBoundingClientRect() },
                              )
                            }
                          >
                            <StatusIcon
                              status={info?.status ?? i.status}
                              color={info?.color ?? statusColors.colorOf(i)}
                              size={14}
                            />
                          </button>
                          {statusFor?.id === i.id && (
                            <Anchored rect={statusFor.rect}>
                              <StatusMenu
                                rows={statusChoices}
                                current={st}
                                onPick={(x) =>
                                  void actions.setNamedStatus([i.id], dropStatus(x, statusRows))
                                }
                                onClose={() => setStatusFor(null)}
                              />
                            </Anchored>
                          )}
                        </span>
                        <span className="bd-name">{i.name}</span>
                      </span>
                      <span className="bd-meta">
                        {effective.showTaskLocations && (
                          <span className="lv-where">{names.get(i.container_id)}</span>
                        )}
                        {n.count > 0 && (
                          <span className="lv-subcount">
                            <SubtaskIcon size={11} />
                            {n.count}
                          </span>
                        )}
                      </span>
                    </div>
                  )
                })}
                {listId &&
                  (adding === g.key ? (
                    <form
                      className="bd-add"
                      onSubmit={(e) => {
                        e.preventDefault()
                        submit(g)
                      }}
                    >
                      <SlashField
                        autoFocus
                        aria-label="Task name"
                        placeholder="Task Name"
                        value={name}
                        onValueChange={setName}
                        submitOnCtrlEnter
                        slash={addSlash}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.stopPropagation()
                            setAdding(null)
                            clear()
                          }
                        }}
                        onBlur={(e) => {
                          if (!name.trim() && !hasPending && !inSlash(e.relatedTarget))
                            setAdding(null)
                        }}
                      />
                      <PendingChips pending={pending} onChange={setPending} />
                    </form>
                  ) : (
                    (!byStatus || !closedName(g.statusName)) && (
                      <button
                        className="lv-add bd-addbtn"
                        onClick={() => {
                          setAdding(g.key)
                          setName('')
                          clear()
                        }}
                      >
                        <Plus size={14} /> Add Task
                      </button>
                    )
                  ))}
              </div>
            </section>
          )
        })}
        {!columns.length && <div className="lv-empty">No tasks here.</div>}
      </div>
      <DragGhost drag={drag} />
    </div>
  )
}
