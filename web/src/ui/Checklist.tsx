import { useState } from 'react'
import { store } from '../data/store'
import { flatten, moveTarget, progress } from '../lib/checklist'
import type { ChecklistItem } from '../lib/types'
import { AddLine } from './AddLine'
import { Draft } from './Draft'
import { X } from './icons'

type Zone = 'before' | 'into' | 'after'

interface Props {
  id: string
  name: string
  items: ChecklistItem[]
}

export function Checklist({ id, name, items }: Props) {
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; zone: Zone } | null>(null)
  const rows = flatten(items)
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
  const drop = (target: ChecklistItem, zone: Zone) => {
    if (!drag || drag === target.id) return
    if (zone === 'into') return void place(drag, target.id, siblingsOf(target.id, drag).length)
    const idx = siblingsOf(target.parent_id, drag).findIndex((r) => r.item.id === target.id)
    void place(drag, target.parent_id, zone === 'before' ? idx : idx + 1)
  }

  return (
    <section className="checklist" aria-label={`Checklist ${name}`}>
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
      <ul className="plain">
        {rows.map(({ item: i, depth }) => (
          <li
            key={i.id}
            className={
              'cl-row' +
              (over?.id === i.id ? ` over-${over.zone}` : '') +
              (drag === i.id ? ' dragging' : '')
            }
            style={{ paddingLeft: depth * 20 }}
            draggable
            onDragStart={(e) => {
              setDrag(i.id)
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDragEnd={() => {
              setDrag(null)
              setOver(null)
            }}
            onDragOver={(e) => {
              if (!drag) return
              e.preventDefault()
              const r = e.currentTarget.getBoundingClientRect()
              const f = (e.clientY - r.top) / r.height
              setOver({ id: i.id, zone: f < 0.3 ? 'before' : f > 0.7 ? 'after' : 'into' })
            }}
            onDrop={(e) => {
              e.preventDefault()
              if (over) drop(i, over.zone)
              setDrag(null)
              setOver(null)
            }}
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
      <AddLine
        label="New item"
        button="Add item"
        onAdd={(n) => store.createChecklistItem(id, n, null)}
      />
    </section>
  )
}
