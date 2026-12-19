import { useState } from 'react'
import {
  dropDownOptions,
  dropDownSelection,
  emojiGlyph,
  encodeDropDown,
  labelOptions,
  ratingMax,
  toBool,
  toNumber,
  toggleLabel,
} from '../lib/fields'
import { fromLocalInput, toLocalInput } from '../lib/format'
import type { FieldDef } from '../lib/types'
import { Draft } from './Draft'
import { Popover } from './Popover'
import {
  AtSign,
  Calendar,
  CircleChevronDown,
  DollarSign,
  Hash,
  Link,
  Phone,
  Settings,
  Sigma,
  SquareCheckBig,
  Star,
  Tag,
  Type,
  Check,
} from 'lucide-react'
import type { ReactNode } from 'react'

interface Props {
  def: FieldDef
  value: unknown
  onChange: (v: unknown) => void
  onSettings?: () => void
}

const TEXT_TYPES = new Set(['text', 'short_text', 'url', 'email', 'phone'])
const ICONS: Record<string, ReactNode> = {
  formula: <Sigma size={14} />,
  number: <Hash size={14} />,
  currency: <DollarSign size={14} />,
  rating: <Star size={14} />,
  emoji: <Star size={14} />,
  checkbox: <SquareCheckBig size={14} />,
  drop_down: <CircleChevronDown size={14} />,
  labels: <Tag size={14} />,
  text: <Type size={14} />,
  short_text: <Type size={14} />,
  date: <Calendar size={14} />,
  url: <Link size={14} />,
  email: <AtSign size={14} />,
  phone: <Phone size={14} />,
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
            <button
              type="button"
              className="prop-btn"
              aria-label={def.name}
              aria-haspopup="listbox"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              {sel ? (
                <span
                  className="chip label"
                  style={sel.color ? { background: sel.color } : undefined}
                >
                  {sel.name}
                </span>
              ) : (
                <span className="empty">–</span>
              )}
            </button>
            {menu && (
              <Popover label={`Choose ${def.name}`} onClose={() => setMenu(false)}>
                <div role="listbox" aria-label={def.name}>
                  <button
                    type="button"
                    className="pop-row"
                    role="option"
                    aria-selected={!sel}
                    onClick={() => {
                      onChange(null)
                      setMenu(false)
                    }}
                  >
                    -
                  </button>
                  {opts.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      className="pop-row"
                      role="option"
                      aria-selected={sel?.id === o.id}
                      onClick={() => {
                        onChange(encodeDropDown(def, o.id))
                        setMenu(false)
                      }}
                    >
                      {o.color && <span className="dot" style={{ background: o.color }} />}
                      {o.name}
                      {sel?.id === o.id && <Check size={14} className="spacer check" />}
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
        const opts = labelOptions(def)
        const chosen = opts.filter((o) => sel.has(o.id))
        return (
          <span className="date-picker">
            <button
              type="button"
              className="prop-btn chips"
              aria-label={def.name}
              aria-haspopup="listbox"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              {chosen.length ? (
                chosen.map((o) => (
                  <span
                    key={o.id}
                    className="chip label"
                    style={o.color ? { background: o.color } : undefined}
                  >
                    {o.label}
                  </span>
                ))
              ) : (
                <span className="empty">–</span>
              )}
            </button>
            {menu && (
              <Popover label={`Choose ${def.name}`} onClose={() => setMenu(false)}>
                <div role="listbox" aria-label={def.name} aria-multiselectable>
                  {opts.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      className="pop-row"
                      role="option"
                      aria-selected={sel.has(o.id)}
                      onClick={() => onChange(toggleLabel(value, o.id))}
                    >
                      <span className="dot" style={{ background: o.color ?? '#555' }} />
                      {o.label}
                      {sel.has(o.id) && <Check size={14} className="spacer check" />}
                    </button>
                  ))}
                </div>
              </Popover>
            )}
          </span>
        )
      }
      case 'number':
      case 'currency':
        return (
          <input
            type="number"
            aria-label={def.name}
            defaultValue={toNumber(value) ?? ''}
            key={String(value)}
            placeholder="–"
            onBlur={(e) => {
              const n = e.target.value === '' ? null : Number(e.target.value)
              if (n !== toNumber(value)) onChange(n)
            }}
          />
        )
      case 'emoji':
      case 'rating': {
        const cur = toNumber(value) ?? 0
        return (
          <div role="group" aria-label={def.name} className="stars">
            {Array.from({ length: ratingMax(def) }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                className={`star${n <= cur ? ' on' : ''}`}
                aria-label={`${n} of ${ratingMax(def)}`}
                aria-pressed={n <= cur}
                onClick={() => onChange(n === cur ? null : n)}
              >
                {emojiGlyph(def)}
              </button>
            ))}
          </div>
        )
      }
      case 'checkbox':
        return (
          <input
            type="checkbox"
            aria-label={def.name}
            checked={toBool(value)}
            onChange={(e) => onChange(e.target.checked)}
          />
        )
      case 'date':
        return (
          <Draft
            type="datetime-local"
            label={def.name}
            value={toLocalInput(toNumber(value))}
            onCommit={(v) => onChange(fromLocalInput(v))}
          />
        )
      case 'formula':
        return (
          <span aria-label={def.name} className="muted" title="Calculated, read-only">
            {empty
              ? '–'
              : (toNumber(value)?.toLocaleString('en-US', { maximumFractionDigits: 2 }) ??
                String(value))}
          </span>
        )
      default:
        if (TEXT_TYPES.has(def.type) && (empty || typeof value === 'string')) {
          return (
            <input
              aria-label={def.name}
              defaultValue={(value as string | null) ?? ''}
              key={String(value)}
              placeholder="–"
              onBlur={(e) => {
                if ((e.target.value || null) !== (value ?? null)) onChange(e.target.value || null)
              }}
            />
          )
        }
        return <span aria-label={def.name}>{empty ? '–' : JSON.stringify(value)}</span>
    }
  }
  return (
    <div className="field">
      <span className="field-name">
        <span className="ficon" aria-hidden="true">
          {ICONS[def.type] ?? <Type size={14} />}
        </span>
        <span className="field-label">{def.name}</span>
        {onSettings && (
          <button
            type="button"
            className="icon-btn field-gear"
            aria-label={`Edit field ${def.name}`}
            onClick={onSettings}
          >
            <Settings size={13} />
          </button>
        )}
      </span>
      <span className="field-val">{body()}</span>
    </div>
  )
}
