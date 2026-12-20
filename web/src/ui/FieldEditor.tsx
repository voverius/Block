import { useRef, useState } from 'react'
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
import { formatMoney } from '../lib/format'
import { formulaText } from '../lib/taskModal'
import type { FieldDef } from '../lib/types'
import { DateInput, OptionList, Popover, dayOfMs, msOfDay } from './controls'
import { Check } from './icons'

interface Props {
  def: FieldDef
  value: unknown
  onChange: (v: unknown) => void
  /** The task's tracked time with subtasks, for formulas of tracked time. */
  trackedMs?: number
}

const TEXT_TYPES = new Set(['text', 'short_text', 'url', 'email', 'phone'])
const NONE = '__none__'

const currencyOf = (def: FieldDef) => {
  const t = (def.config as { currency_type?: unknown } | null)?.currency_type
  return typeof t === 'string' ? t : 'EUR'
}

/** A number or money value: shown formatted, typed as a plain number on focus. */
function NumberValue({ def, value, onChange }: Omit<Props, 'trackedMs'>) {
  const n = toNumber(value)
  const money = def.type === 'currency'
  const [editing, setEditing] = useState(false)
  const shown =
    n === null
      ? ''
      : money
        ? formatMoney(Math.round(n * 100), currencyOf(def))
        : n.toLocaleString('en-US', { maximumFractionDigits: 2 })
  return (
    <span className={`tp-num${money ? ' money' : ''}`}>
      {money && editing && <span className="tp-num-prefix">€</span>}
      <input
        aria-label={def.name}
        inputMode="decimal"
        className="tp-inline"
        placeholder="–"
        key={`${String(value)}${editing}`}
        defaultValue={editing ? (n ?? '') : shown}
        onFocus={() => setEditing(true)}
        onBlur={(e) => {
          setEditing(false)
          const raw = e.target.value.replace(/[€,\s]/g, '')
          const next = raw === '' ? null : Number(raw)
          if (next !== null && Number.isNaN(next)) return
          if (next !== n) onChange(next)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
      />
    </span>
  )
}

/**
 * The value of one custom field in the task modal's properties grid (the label is the grid's):
 * empty shows `–`, a click edits it; formulas are read-only and formatted by type.
 */
export function FieldEditor({ def, value, onChange, trackedMs = 0 }: Props) {
  const [menu, setMenu] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const empty = value === null || value === undefined || value === ''
  switch (def.type) {
    case 'drop_down': {
      const sel = dropDownSelection(def, value)
      return (
        <>
          <button
            ref={anchor}
            type="button"
            className="tp-value"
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
              <span className="tp-dash">–</span>
            )}
          </button>
          {menu && (
            <Popover label={def.name} anchor={anchor} onClose={() => setMenu(false)}>
              <OptionList
                label={def.name}
                value={sel?.id ?? NONE}
                options={[
                  { value: NONE, label: '–' },
                  ...dropDownOptions(def).map((o) => ({
                    value: o.id,
                    label: o.name,
                    dot: o.color ?? undefined,
                  })),
                ]}
                onPick={(id) => {
                  onChange(id === NONE ? null : encodeDropDown(def, id))
                  setMenu(false)
                }}
              />
            </Popover>
          )}
        </>
      )
    }
    case 'labels': {
      const sel = new Set(Array.isArray(value) ? value.map(String) : [])
      const opts = labelOptions(def)
      const chosen = opts.filter((o) => sel.has(o.id))
      return (
        <>
          <button
            ref={anchor}
            type="button"
            className="tp-value chips"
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
              <span className="tp-dash">–</span>
            )}
          </button>
          {menu && (
            <Popover label={def.name} anchor={anchor} onClose={() => setMenu(false)}>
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
                    <span className="dot" style={{ background: o.color ?? 'var(--text-3)' }} />
                    {o.label}
                    {sel.has(o.id) && <Check size={14} className="spacer check" />}
                  </button>
                ))}
              </div>
            </Popover>
          )}
        </>
      )
    }
    case 'number':
    case 'currency':
      return <NumberValue def={def} value={value} onChange={onChange} />
    case 'emoji':
    case 'rating': {
      const cur = toNumber(value) ?? 0
      const max = ratingMax(def)
      const glyph = emojiGlyph(def)
      return (
        <div role="group" aria-label={def.name} className="stars">
          {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              type="button"
              className={`star${n <= cur ? ' on' : ''}`}
              aria-label={`${n} of ${max}`}
              aria-pressed={n <= cur}
              title={n === cur ? 'Clear' : `${n} of ${max}`}
              onClick={() => onChange(n === cur ? null : n)}
            >
              {glyph}
            </button>
          ))}
          {/* the value in words: the dimmed symbols alone are not a reliable reading */}
          <span className="stars-value">{cur > 0 ? `${cur}/${max}` : '–'}</span>
        </div>
      )
    }
    case 'checkbox':
      return (
        <label className="tp-check">
          <input
            type="checkbox"
            aria-label={def.name}
            checked={toBool(value)}
            onChange={(e) => onChange(e.target.checked)}
          />
        </label>
      )
    case 'date': {
      const ms = toNumber(value)
      return (
        <DateInput
          label={def.name}
          hideLabel
          optional
          value={ms === null ? null : dayOfMs(ms)}
          onChange={(day) => {
            if (day === null) return onChange(null)
            const at = msOfDay(day)
            // A new day keeps the time of day the value had.
            if (at !== null) onChange(at + (ms === null ? 0 : ms - (msOfDay(dayOfMs(ms)) ?? ms)))
          }}
        />
      )
    }
    case 'formula': {
      const text = formulaText(def, value, trackedMs)
      return (
        <span aria-label={def.name} className="tp-formula" title="Calculated, read-only">
          {text === '–' ? <span className="tp-dash">–</span> : text}
        </span>
      )
    }
    default:
      if (TEXT_TYPES.has(def.type) && (empty || typeof value === 'string')) {
        return (
          <input
            aria-label={def.name}
            className="tp-inline"
            defaultValue={(value as string | null) ?? ''}
            key={String(value)}
            placeholder="–"
            onBlur={(e) => {
              if ((e.target.value || null) !== (value ?? null)) onChange(e.target.value || null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
        )
      }
      return <span aria-label={def.name}>{empty ? '–' : JSON.stringify(value)}</span>
  }
}
