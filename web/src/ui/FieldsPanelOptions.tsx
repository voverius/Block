import { useEffect, useRef, useState } from 'react'
import { GripVertical } from 'lucide-react'
import { sortRows, validateRows, type OptionRow, type OptionSort } from '../lib/fields'
import { IconButton, Popover, Select } from './controls'
import { Plus, Trash2 } from './icons'

/** Four rows of six: greys, blues, greens, purples, reds, oranges and yellows. */
// prettier-ignore
export const FP_PALETTE = [
  '#87909e', '#5f6b7a', '#3a4556', '#2b3340', '#6d7a8c', '#b9c0cb',
  '#4194f6', '#1e6fd9', '#56b7e8', '#12a594', '#3db88b', '#2c8c5e',
  '#6347ea', '#9b87f5', '#c084fc', '#d946a8', '#e5484d', '#d21e24',
  '#e8875a', '#f08c1a', '#ffc53d', '#e5b567', '#a4743a', '#7a5230',
]

const HEX = /^#[0-9a-f]{6}$/i

function ColourDot({
  color,
  onPick,
}: {
  color: string | null
  onPick: (c: string | null) => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [hex, setHex] = useState('')
  const pick = (c: string | null) => {
    onPick(c)
    setOpen(false)
  }
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={`fp-dot${color ? '' : ' none'}`}
        style={color ? { background: color } : undefined}
        aria-label="Option colour"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      />
      {open && (
        <Popover label="Color" anchor={ref} onClose={() => setOpen(false)} className="fp-palette">
          <button type="button" className="fp-none-row" onClick={() => pick(null)}>
            <span className="fp-dot none" /> No colour
          </button>
          <div className="fp-swatches">
            {FP_PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                className="fp-swatch"
                style={{ background: c }}
                aria-label={c}
                aria-pressed={c === color}
                onClick={() => pick(c)}
              />
            ))}
          </div>
          <input
            className="ui-input fp-hex"
            aria-label="Custom hex colour"
            placeholder="#RRGGBB"
            value={hex}
            maxLength={7}
            onChange={(e) => setHex(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              const v = hex.startsWith('#') ? hex : `#${hex}`
              if (HEX.test(v)) pick(v.toLowerCase())
            }}
          />
        </Popover>
      )}
    </>
  )
}

interface Props {
  /** Every row carries an id from the start, so defaults can point at new rows. */
  rows: OptionRow[]
  onRows: (rows: OptionRow[]) => void
  sort: OptionSort
  onSort: (s: OptionSort) => void
  defaults: string[]
  onDefaults: (ids: string[]) => void
  /** Labels allow several defaults, a drop down one. */
  multi: boolean
  newId: () => string
}

const SORTS = [
  { value: 'manual', label: 'Manual' },
  { value: 'az', label: 'A–Z' },
  { value: 'za', label: 'Z–A' },
] as const

/** Option rows of a drop down or labels field: colour, label, reorder, default and delete. */
export function OptionsEditor(p: Props) {
  const { rows, onRows, defaults } = p
  const errors = validateRows(rows)
  const list = useRef<HTMLUListElement>(null)
  const focus = useRef<{ id: string; grip: boolean } | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  useEffect(() => {
    const f = focus.current
    if (!f) return
    focus.current = null
    const sel = `[data-id="${f.id}"] ${f.grip ? '.fp-grip' : '.fp-opt-input'}`
    list.current?.querySelector<HTMLElement>(sel)?.focus()
  })

  const edit = (next: OptionRow[]) => {
    onRows(next)
    p.onSort('manual')
  }
  const add = (at = rows.length) => {
    const id = p.newId()
    focus.current = { id, grip: false }
    const next = [...rows]
    next.splice(at, 0, { id, label: '', color: FP_PALETTE[(rows.length * 5) % 24]! })
    edit(next)
  }
  const move = (from: number, to: number, keepFocus: boolean) => {
    if (to < 0 || to >= rows.length || to === from) return
    const next = [...rows]
    const [row] = next.splice(from, 1)
    next.splice(to, 0, row!)
    if (keepFocus) focus.current = { id: row!.id!, grip: true }
    edit(next)
  }
  const patch = (i: number, change: Partial<OptionRow>) =>
    edit(rows.map((r, k) => (k === i ? { ...r, ...change } : r)))
  const toggleDefault = (id: string) => {
    const on = defaults.includes(id)
    if (p.multi) p.onDefaults(on ? defaults.filter((d) => d !== id) : [...defaults, id])
    else p.onDefaults(on ? [] : [id])
  }
  const onDragMove = (e: React.PointerEvent, id: string) => {
    if (drag !== id || !list.current) return
    const els = [...list.current.querySelectorAll<HTMLElement>('.fp-opt')]
    const to = els.findIndex((el) => {
      const r = el.getBoundingClientRect()
      return e.clientY >= r.top && e.clientY <= r.bottom
    })
    const from = rows.findIndex((r) => r.id === id)
    if (to >= 0) move(from, to, false)
  }

  return (
    <div className="fp-options">
      <div className="fp-opt-head">
        <span className="fp-label">Dropdown options*</span>
        <Select
          label="Sort options"
          hideLabel
          className="fp-sort"
          value={p.sort}
          options={SORTS.map((s) => ({ ...s }))}
          onChange={(v) => {
            if (v !== 'manual') onRows(sortRows(rows, v))
            p.onSort(v)
          }}
        />
      </div>
      <ul ref={list} className="plain fp-opt-list">
        {rows.map((r, i) => (
          <li key={r.id} data-id={r.id} className={`fp-opt${drag === r.id ? ' dragging' : ''}`}>
            <button
              type="button"
              className="fp-grip"
              aria-label={`Reorder ${r.label || 'option'} (arrow keys move it)`}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture?.(e.pointerId)
                setDrag(r.id)
              }}
              onPointerMove={(e) => onDragMove(e, r.id!)}
              onPointerUp={() => setDrag(null)}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                e.preventDefault()
                move(i, i + (e.key === 'ArrowUp' ? -1 : 1), true)
              }}
            >
              <GripVertical size={14} />
            </button>
            <ColourDot color={r.color} onPick={(c) => patch(i, { color: c })} />
            <input
              className="ui-input fp-opt-input"
              aria-label={`Option ${i + 1}`}
              aria-invalid={errors[i] ? true : undefined}
              placeholder="Option"
              value={r.label}
              onChange={(e) => patch(i, { label: e.target.value })}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                add(i + 1)
              }}
            />
            <button
              type="button"
              className="fp-default"
              aria-pressed={defaults.includes(r.id!)}
              onClick={() => toggleDefault(r.id!)}
            >
              {defaults.includes(r.id!) ? 'Default' : 'Set default'}
            </button>
            <IconButton
              label={`Delete option ${r.label || i + 1}`}
              icon={<Trash2 size={14} />}
              className="fp-opt-del"
              onClick={() => {
                edit(rows.filter((_, k) => k !== i))
                p.onDefaults(defaults.filter((d) => d !== r.id))
              }}
            />
            {errors[i] && (
              <span className="fp-err" role="alert">
                {errors[i] === 'empty' ? 'Enter a name for this option' : 'This name is used twice'}
              </span>
            )}
          </li>
        ))}
      </ul>
      <button type="button" className="fp-add" onClick={() => add()}>
        <Plus size={14} /> Add option
      </button>
    </div>
  )
}
