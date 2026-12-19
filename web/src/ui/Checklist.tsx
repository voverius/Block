import { useEffect, useRef, useState } from 'react'
import { store } from '../data/store'
import { flatten, moveTarget, newItemParent, progress } from '../lib/checklist'
import type { ChecklistItem } from '../lib/types'
import { AddLine } from './AddLine'
import { Draft } from './Draft'
import { X } from './icons'
import { DragGhost, usePointerDrag } from './pointerDrag'
import { undoStack } from '../lib/undo'

type Zone = 'before' | 'into' | 'after'

interface Props {
  id: string
  name: string
  items: ChecklistItem[]
  /** Just created: its first item's field takes focus. */
  focusAdd?: boolean
}

export function Checklist({ id, name, items, focusAdd }: Props) {
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    if (focusAdd) box.current?.querySelector<HTMLInputElement>('.cl-add input')?.focus()
  }, [focusAdd])
  const [over, setOver] = useState<{ id: string; zone: Zone } | null>(null)
  const overRef = useRef(over)
  // Where the next added item goes: Tab nests it under the previous item, Shift+Tab un-nests.
  const [addParent, setAddParent] = useState<string | null>(null)
  const rows = flatten(items)
  const parentLive = addParent !== null && items.some((i) => i.id === addParent)
  const addUnder = parentLive ? addParent : null
  const addDepth =
    addUnder === null ? 0 : (rows.find((r) => r.item.id === addUnder)?.depth ?? -1) + 1
  const { done, total } = progress(items)

  const place = async (itemId: string, parent: string | null, index: number) => {
    const t = moveTarget(items, itemId, parent, index)
    if (t) await store.update('checklist_items', itemId, t)
  }
  const siblingsOf = (parent: string | null, except: string) =>
    flatten(items).filter((r) => r.item.parent_id === parent && r.item.id !== except)
  const indent = (item: ChecklistItem) => {
    const sibs = flatten(items).filter((r) => r.item.parent_id === item.parent_id)
    const at = sibs.findIndex((r) => r.item.id === item.id)
    const prev = sibs[at - 1]
    if (prev) void place(item.id, prev.item.id, siblingsOf(prev.item.id, item.id).length)
  }
  const outdent = (item: ChecklistItem) => {
    const parent = items.find((i) => i.id === item.parent_id)
    if (!parent) return
    const idx = siblingsOf(parent.parent_id, item.id).findIndex((r) => r.item.id === parent.id)
    void place(item.id, parent.parent_id, idx + 1)
  }
  const mark = (o: typeof over) => {
    if (JSON.stringify(o) === JSON.stringify(overRef.current)) return
    overRef.current = o
    setOver(o)
  }
  const listRef = useRef<HTMLUListElement>(null)
  // Reordering by pointer (mouse from the grip, finger by long press); one undo step per drop.
  const { drag: dragging, source } = usePointerDrag({
    onMove: (id, x, y) => {
      const el = document.elementFromPoint(x, y)
      const row = el && listRef.current?.contains(el) && el.closest<HTMLElement>('[data-cl]')
      if (!row || row.dataset.cl === id) return mark(null)
      const r = row.getBoundingClientRect()
      const f = (y - r.top) / r.height
      mark({ id: row.dataset.cl!, zone: f < 0.3 ? 'before' : f > 0.7 ? 'after' : 'into' })
    },
    onDrop: (id) => {
      const o = overRef.current
      mark(null)
      const target = o && items.find((i) => i.id === o.id)
      const moving = items.find((i) => i.id === id)
      if (!o || !target || !moving) return
      const sibs = (parent: string | null) => siblingsOf(parent, id)
      const to =
        o.zone === 'into'
          ? { parent: target.id, index: sibs(target.id).length }
          : {
              parent: target.parent_id,
              index:
                sibs(target.parent_id).findIndex((r) => r.item.id === target.id) +
                (o.zone === 'before' ? 0 : 1),
            }
      const t = moveTarget(items, id, to.parent, to.index)
      if (!t) return
      const { parent_id, position } = moving
      void store.update('checklist_items', id, t).then(() => {
        undoStack.push(`Reordered “${moving.name}”`, async () => {
          await store.update('checklist_items', id, { parent_id, position })
        })
      })
    },
    onCancel: () => mark(null),
  })
  const drag = dragging?.id ?? null

  return (
    <section className="checklist" aria-label={`Checklist ${name}`} ref={box}>
      <div className="cl-head">
        <Draft
          label="Checklist name"
          className="plain-input cl-title"
          value={name}
          onCommit={(v) => v.trim() && void store.update('checklists', id, { name: v.trim() })}
        />
        <span className="muted small" aria-label="Progress">
          {done}/{total}
        </span>
        <span className="spacer" />
        <button
          className="icon-btn"
          aria-label={`Delete checklist ${name}`}
          onClick={() => void store.remove('checklists', id)}
        >
          <X size={13} />
        </button>
      </div>
      {total > 0 && (
        <div
          className="bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
        >
          <span style={{ width: `${(done / total) * 100}%` }} />
        </div>
      )}
      <ul className="plain" ref={listRef}>
        {rows.map(({ item: i, depth }) => (
          <li
            key={i.id}
            className={
              'cl-row' +
              (over?.id === i.id ? ` over-${over.zone}` : '') +
              (drag === i.id ? ' dragging' : '')
            }
            style={{ paddingLeft: depth * 20 }}
            data-cl={i.id}
            {...source(i.id, i.name, '.grip')}
          >
            <span className="grip" aria-hidden="true">
              ⠿
            </span>
            <input
              type="checkbox"
              aria-label={`Done: ${i.name}`}
              checked={!!i.resolved}
              onChange={(e) =>
                void store.update('checklist_items', i.id, { resolved: e.target.checked ? 1 : 0 })
              }
            />
            <Draft
              label={`Checklist item ${i.name}`}
              className="grow plain-input"
              value={i.name}
              onKeyDownCapture={(e) => {
                if (e.key !== 'Tab') return
                e.preventDefault()
                if (e.shiftKey) outdent(i)
                else indent(i)
              }}
              onCommit={(v) =>
                v.trim() && void store.update('checklist_items', i.id, { name: v.trim() })
              }
            />
            <button
              className="icon-btn"
              aria-label={`Delete ${i.name}`}
              onClick={() => void store.remove('checklist_items', i.id)}
            >
              <X size={13} />
            </button>
          </li>
        ))}
      </ul>
      <DragGhost drag={dragging} />
      <div className="cl-add" style={{ paddingLeft: addDepth * 20 }}>
        <AddLine
          label="New item"
          button="Add item"
          onKey={(e) => {
            if (e.key !== 'Tab') return
            e.preventDefault()
            setAddParent(newItemParent(items, addUnder, e.shiftKey ? 'out' : 'in'))
          }}
          onAdd={(n) => store.createChecklistItem(id, n, addUnder)}
        />
      </div>
    </section>
  )
}
