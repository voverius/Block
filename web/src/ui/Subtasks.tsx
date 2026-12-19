import { useMemo, useState } from 'react'
import { store } from '../data/store'
import { usePersisted, useStatusColors } from '../app'
import { toggleIn } from '../lib/persist'
import { isClosed } from '../lib/status'
import { subtaskPosition } from '../lib/subtasks'
import type { Item } from '../lib/types'
import { AddLine } from './AddLine'
import { StatusPicker } from './StatusPicker'
import { Caret, Play } from './icons'

interface Props {
  parent: Item
  all: Item[]
  onOpen: (id: string) => void
  adding: boolean
  onAddingChange: (adding: boolean) => void
}

export function Subtasks({ parent, all, onOpen, adding, onAddingChange }: Props) {
  const statusColors = useStatusColors()
  // Collapsed subtask rows, kept for every task panel (subtask ids are unique).
  const [collapsedIds, setCollapsedIds] = usePersisted<string[]>('block.subtasks.collapsed', [])
  const collapsed = useMemo(() => new Set(collapsedIds), [collapsedIds])
  const [picker, setPicker] = useState<string | null>(null)
  const [addUnder, setAddUnder] = useState<string | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; zone: 'before' | 'after' } | null>(null)
  const kids = (id: string) =>
    all.filter((i) => i.parent_item_id === id).sort((a, b) => a.position - b.position)
  const count = (id: string, depth = 0): [number, number] =>
    depth > 12
      ? [0, 0]
      : kids(id).reduce<[number, number]>(
          (a, k) => {
            const [d, t] = count(k.id, depth + 1)
            return [a[0] + d + (isClosed(k.status) ? 1 : 0), a[1] + t + 1]
          },
          [0, 0],
        )
  const add = (under: Item) => (n: string) =>
    store.createItem({
      container_id: under.container_id,
      parent_item_id: under.id,
      name: n,
    })
  const sameParent = (id: string, to: Item) =>
    id !== to.id && all.find((i) => i.id === id)?.parent_item_id === to.parent_item_id
  const endDrag = () => {
    setDrag(null)
    setOver(null)
  }
  const dropOn = (targetId: string, zone: 'before' | 'after') => {
    const position = drag ? subtaskPosition(all, drag, targetId, zone) : null
    if (drag && position !== null) void store.update('items', drag, { position })
    endDrag()
  }
  const toggle = (id: string) => setCollapsedIds(toggleIn(collapsedIds, id))
  const render = (id: string, depth: number) =>
    depth > 12
      ? []
      : kids(id).map((s) => {
          const sub = kids(s.id)
          const [done, total] = count(s.id)
          return (
            <li key={s.id}>
              <div
                className={
                  'subtask' +
                  (over?.id === s.id ? ` over-${over.zone}` : '') +
                  (drag === s.id ? ' dragging' : '')
                }
                style={{ paddingLeft: depth * 20 }}
                draggable
                onDragStart={(e) => {
                  e.stopPropagation()
                  setDrag(s.id)
                  e.dataTransfer.effectAllowed = 'move'
                }}
                onDragEnd={endDrag}
                onDragOver={(e) => {
                  if (!drag || !sameParent(drag, s)) return
                  e.preventDefault()
                  e.stopPropagation()
                  const r = e.currentTarget.getBoundingClientRect()
                  setOver({ id: s.id, zone: e.clientY - r.top < r.height / 2 ? 'before' : 'after' })
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  if (over) dropOn(s.id, over.zone)
                }}
              >
                {sub.length > 0 ? (
                  <button
                    className="icon-btn"
                    aria-label={`${collapsed.has(s.id) ? 'Expand' : 'Collapse'} ${s.name}`}
                    aria-expanded={!collapsed.has(s.id)}
                    onClick={() => toggle(s.id)}
                  >
                    <Caret open={!collapsed.has(s.id)} size={9} />
                  </button>
                ) : (
                  <span className="icon-btn" />
                )}
                <StatusPicker
                  compact
                  status={s.status}
                  palette={statusColors.paletteOf(s.container_id)}
                  color={statusColors.colorOf(s)}
                  open={picker === s.id}
                  onOpenChange={(o) => setPicker(o ? s.id : null)}
                  onChange={(st) => void store.setStatus(s.id, st)}
                />
                <button className="link grow" onClick={() => onOpen(s.id)}>
                  {s.name}
                </button>
                {total > 0 && (
                  <span className="muted small" aria-label="Subtask progress">
                    {done}/{total}
                  </span>
                )}
                <button
                  className="icon-btn"
                  aria-label={`Add subtask under ${s.name}`}
                  onClick={() => setAddUnder(s.id)}
                >
                  +
                </button>
                <button
                  className="icon-btn"
                  aria-label={`Start timer on ${s.name}`}
                  onClick={() => void store.startTimer(s.id)}
                >
                  <Play size={9} fill="currentColor" />
                </button>
              </div>
              {addUnder === s.id && (
                <div style={{ paddingLeft: (depth + 1) * 20 }}>
                  <AddLine
                    label="New subtask"
                    button="Add"
                    autoFocus
                    onDone={() => setAddUnder(null)}
                    onAdd={add(s)}
                  />
                </div>
              )}
              {!collapsed.has(s.id) && <ul className="plain">{render(s.id, depth + 1)}</ul>}
            </li>
          )
        })
  const [done, total] = count(parent.id)
  return (
    <section aria-label="Subtasks">
      {total > 0 && (
        <p className="muted small" aria-label="Subtask total">
          {done}/{total} done
        </p>
      )}
      <ul className="plain">{render(parent.id, 0)}</ul>
      {adding && (
        <AddLine
          label="New subtask"
          button="Add subtask"
          autoFocus
          onDone={() => onAddingChange(false)}
          onAdd={add(parent)}
        />
      )}
    </section>
  )
}
