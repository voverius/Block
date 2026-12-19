import { useMemo, useState } from 'react'
import { usePersisted, useNow } from '../app'
import { store } from '../data/store'
import { isClosed, mapStatus } from '../lib/status'
import { buildGroups, type Data, type Group } from '../lib/views'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import type { ViewProps } from './LocationView'
import { CircleCheck, Plus, PriorityFlag, StatusIcon, SubtaskIcon } from './icons'

/** A board view: one column per status with a card for each task. Cards are not draggable. */
export function BoardView({ view, rows, byId, names, listId, statusRows, onOpen }: ViewProps) {
  const [closedOverride, setClosedOverride] = usePersisted<boolean | null>(
    `block.vc.${view.id}`,
    null,
  )
  const showClosed = closedOverride ?? view.filters.showClosed
  const [adding, setAdding] = useState<string | null>(null)
  const [name, setName] = useState('')
  const now = useNow(60_000, true)
  const defRows = useLiveQuery(() => db.field_defs.toArray(), [], [])
  const data: Data = useMemo(
    () => ({
      values: new Map(),
      defs: new Map(defRows.map((d) => [d.id, d])),
      tracked: new Map(),
    }),
    [defRows],
  )
  const closedName = (n: string | null) => {
    const r = statusRows.find((x) => x.name.trim().toLowerCase() === (n ?? '').toLowerCase())
    return isClosed(mapStatus(n ?? '', r?.type ?? null))
  }
  const columns = useMemo(
    () =>
      buildGroups(rows, {
        view: {
          ...view,
          grouping: { field: 'status', dir: -1, collapsed: [] },
          showEmptyStatuses: !view.filters.fields.length,
        },
        data,
        statusRows,
        showClosed,
        search: '',
        filtersOn: true,
        now,
      }).filter((g) => showClosed || !closedName(g.statusName)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, view, data, statusRows, showClosed, now],
  )

  const color = (g: Group) => statusRows.find((r) => r.name.trim().toLowerCase() === g.key)?.color
  const glyph = (g: Group) =>
    mapStatus(g.label, statusRows.find((r) => r.name.trim().toLowerCase() === g.key)?.type ?? null)

  const submit = (g: Group) => {
    const n = name.trim()
    if (!n || !listId) return
    void store.createItem({ container_id: listId, name: n }).then((it) => {
      const s = glyph(g)
      if (s !== 'todo') void store.setStatus(it.id, s)
      setName('')
      setAdding(null)
    })
  }

  return (
    <div className="board-view">
      <div className="lv-toolbar">
        <span className="lv-chip">Status</span>
        <span className="spacer" />
        <button
          className={`tbtn icon${showClosed ? ' on' : ''}`}
          aria-pressed={showClosed}
          aria-label="Show closed tasks"
          title={showClosed ? 'Hide closed tasks' : 'Show closed tasks'}
          onClick={() => setClosedOverride(!showClosed)}
        >
          <CircleCheck size={16} />
        </button>
      </div>
      <div className="bd-scroll">
        {columns.map((g) => {
          const c = color(g) ?? '#87909e'
          return (
            <section key={g.key} className="bd-col" aria-label={g.label}>
              <header className="bd-head" style={{ borderTopColor: c }}>
                <StatusIcon status={glyph(g)} color={c} size={13} />
                <span className="bd-title">{g.label}</span>
                <span className="lv-gcount">{g.roots.length}</span>
              </header>
              <div className="bd-cards">
                {g.roots.map((n) => {
                  const i = n.item
                  const parent = i.parent_item_id ? byId.get(i.parent_item_id) : undefined
                  return (
                    <button key={i.id} className="bd-card" onClick={() => onOpen(i.id)}>
                      {parent && view.showParentNames && (
                        <span className="bd-parent">
                          <SubtaskIcon size={11} />
                          {parent.name}
                        </span>
                      )}
                      <span className="bd-name">{i.name}</span>
                      <span className="bd-meta">
                        {view.showTaskLocations && (
                          <span className="lv-where">{names.get(i.container_id)}</span>
                        )}
                        {i.priority ? <PriorityFlag priority={i.priority} size={13} /> : null}
                        {n.count > 0 && (
                          <span className="lv-subcount">
                            <SubtaskIcon size={11} />
                            {n.count}
                          </span>
                        )}
                      </span>
                    </button>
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
                      <input
                        autoFocus
                        aria-label="Task name"
                        placeholder="Task Name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        onKeyDown={(e) => e.key === 'Escape' && setAdding(null)}
                        onBlur={() => !name.trim() && setAdding(null)}
                      />
                    </form>
                  ) : (
                    <button
                      className="lv-add bd-addbtn"
                      onClick={() => {
                        setAdding(g.key)
                        setName('')
                      }}
                    >
                      <Plus size={14} /> Add Task
                    </button>
                  ))}
              </div>
            </section>
          )
        })}
        {!columns.length && <div className="lv-empty">No tasks here.</div>}
      </div>
    </div>
  )
}
