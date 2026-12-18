import {
  dropDownOptions, emojiGlyph, labelOptions, ratingMax, toBool, toNumber,
} from '../lib/fields'
import type { FieldDef } from '../lib/types'

interface Props {
  def: FieldDef
  value: unknown
  onChange: (v: unknown) => void
}

const TEXT_TYPES = new Set(['text', 'short_text', 'url', 'email', 'phone'])

export function FieldEditor({ def, value, onChange }: Props) {
  const body = () => {
    switch (def.type) {
      case 'drop_down': {
        const opts = dropDownOptions(def)
        const cur = toNumber(value)
        return (
          <select aria-label={def.name} value={cur === null ? '' : String(cur)}
            onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">—</option>
            {opts.map((o) => <option key={o.id} value={o.orderindex}>{o.name}</option>)}
          </select>
        )
      }
      case 'labels': {
        const sel = new Set(Array.isArray(value) ? value.map(String) : [])
        return (
          <div className="chips">
            {labelOptions(def).map((o) => (
              <label key={o.id} className="chip check">
                <input type="checkbox" checked={sel.has(o.id)} onChange={(e) => {
                  const next = new Set(sel)
                  if (e.target.checked) next.add(o.id)
                  else next.delete(o.id)
                  onChange([...next])
                }} />
                {o.label}
              </label>
            ))}
          </div>
        )
      }
      case 'number':
      case 'currency':
        return (
          <input type="number" aria-label={def.name} defaultValue={toNumber(value) ?? ''}
            key={String(value)}
            onBlur={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />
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
      case 'formula':
        return <span aria-label={def.name}>{value === null || value === undefined ? '—' : String(value)}</span>
      default:
        if (TEXT_TYPES.has(def.type) && (value === null || value === undefined || typeof value === 'string')) {
          return (
            <input aria-label={def.name} defaultValue={(value as string | null) ?? ''}
              key={String(value)} onBlur={(e) => onChange(e.target.value || null)} />
          )
        }
        return <span aria-label={def.name}>{value === null || value === undefined ? '—' : JSON.stringify(value)}</span>
    }
  }
  return <div className="field"><span>{def.name}</span>{body()}</div>
}
