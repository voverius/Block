import { useState } from 'react'
import {
  dropDownOptions, dropDownSelection, emojiGlyph, encodeDropDown, labelOptions, ratingMax,
  toBool, toNumber, toggleLabel,
} from '../lib/fields'
import { fromLocalInput, toLocalInput } from '../lib/format'
import type { FieldDef } from '../lib/types'
import { Draft } from './Draft'
import { Popover } from './Popover'

interface Props {
  def: FieldDef
  value: unknown
  onChange: (v: unknown) => void
  onSettings?: () => void
}

const TEXT_TYPES = new Set(['text', 'short_text', 'url', 'email', 'phone'])
const ICONS: Record<string, string> = {
  formula: 'ƒ', number: '#', currency: '$', rating: '★', emoji: '★', checkbox: '☑',
  drop_down: '▾', labels: '⚑', text: 'T', short_text: 'T', date: '▦', url: '↗', email: '@',
  phone: '☎',
}

export function FieldEditor({ def, value, onChange, onSettings }: Props) {
  const [menu, setMenu] = useState(false)
  const empty = value === null || value === undefined || value === ''
  const body = () => {
    switch (def.type) {
      case 'drop_down': {
        const opts = dropDownOptions(def)
        const sel = dropDownSelection(def, value)
        return (
          <span className="date-picker">
            <button type="button" className="prop-btn" aria-label={def.name} aria-haspopup="listbox"
              aria-expanded={menu} onClick={() => setMenu(!menu)}>
              {sel ? <span className="chip" style={sel.color ? { background: sel.color, color: '#fff' } : undefined}>
                {sel.name}</span> : <span className="muted">-</span>}
            </button>
            {menu && (
              <Popover label={`Choose ${def.name}`} onClose={() => setMenu(false)}>
                <div role="listbox" aria-label={def.name}>
                  <button type="button" className="pop-row" role="option" aria-selected={!sel}
                    onClick={() => { onChange(null); setMenu(false) }}>-</button>
                  {opts.map((o) => (
                    <button key={o.id} type="button" className="pop-row" role="option"
                      aria-selected={sel?.id === o.id}
                      onClick={() => { onChange(encodeDropDown(def, o.id)); setMenu(false) }}>
                      {o.color && <span className="dot" style={{ background: o.color }} />}
                      {o.name}
                      {sel?.id === o.id && <span className="spacer check">✓</span>}
                    </button>
                  ))}
                </div>
              </Popover>
            )}
          </span>
        )
      }
      case 'labels': {
        const sel = new Set(Array.isArray(value) ? value.map(String) : [])
        return (
          <div className="chips" role="group" aria-label={def.name}>
            {labelOptions(def).map((o) => (
              <button key={o.id} type="button" aria-pressed={sel.has(o.id)}
                className={`chip pick${sel.has(o.id) ? ' on' : ''}`}
                style={sel.has(o.id) && o.color ? { background: o.color, color: '#fff' } : undefined}
                onClick={() => onChange(toggleLabel(value, o.id))}>
                {o.label}
              </button>
            ))}
          </div>
        )
      }
      case 'number':
      case 'currency':
        return (
          <input type="number" aria-label={def.name} defaultValue={toNumber(value) ?? ''}
            key={String(value)} placeholder="-"
            onBlur={(e) => {
              const n = e.target.value === '' ? null : Number(e.target.value)
              if (n !== toNumber(value)) onChange(n)
            }} />
        )
      case 'emoji':
      case 'rating': {
        const cur = toNumber(value) ?? 0
        return (
          <div role="group" aria-label={def.name} className="stars">
            {Array.from({ length: ratingMax(def) }, (_, i) => i + 1).map((n) => (
              <button key={n} type="button" className={`star${n <= cur ? ' on' : ''}`}
                aria-label={`${n} of ${ratingMax(def)}`} aria-pressed={n <= cur}
                onClick={() => onChange(n === cur ? null : n)}>{emojiGlyph(def)}</button>
            ))}
          </div>
        )
      }
      case 'checkbox':
        return (
          <input type="checkbox" aria-label={def.name} checked={toBool(value)}
            onChange={(e) => onChange(e.target.checked)} />
        )
      case 'date':
        return (
          <Draft type="datetime-local" label={def.name}
            value={toLocalInput(toNumber(value))}
            onCommit={(v) => onChange(fromLocalInput(v))} />
        )
      case 'formula':
        return (
          <span aria-label={def.name} className="muted" title="Calculated, read-only">
            {empty ? '-' : String(value)}
          </span>
        )
      default:
        if (TEXT_TYPES.has(def.type) && (empty || typeof value === 'string')) {
          return (
            <input aria-label={def.name} defaultValue={(value as string | null) ?? ''}
              key={String(value)} placeholder="-" onBlur={(e) => {
                if ((e.target.value || null) !== (value ?? null)) onChange(e.target.value || null)
              }} />
          )
        }
        return <span aria-label={def.name}>{empty ? '-' : JSON.stringify(value)}</span>
    }
  }
  return (
    <div className="field">
      <span className="field-name">
        <span className="ficon" aria-hidden="true">{ICONS[def.type] ?? '•'}</span>
        {def.name}
        {onSettings && (
          <button type="button" className="icon-btn field-gear" aria-label={`Edit field ${def.name}`}
            onClick={onSettings}>⚙</button>
        )}
      </span>
      {body()}
    </div>
  )
}
