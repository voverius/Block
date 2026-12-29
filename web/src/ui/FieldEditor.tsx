import { useRef, useState, type ReactNode } from 'react'
import {
  dropDownOptions,
  dropDownSelection,
  emojiGlyph,
  encodeDropDown,
  labelOptions,
  ratingMax,
  toBool,
  numberText,
  toNumber,
  toggleLabel,
} from '../lib/fields'
import { formatMoney } from '../lib/format'
import { formulaText } from '../lib/taskModal'
import { autoWeekValue, canAutoWeek, isWeekAuto, isWeekOverride } from '../lib/weekField'
import { fieldAuto } from '../data/fieldAuto'
import type { FieldDef } from '../lib/types'
import { DateInput, OptionList, Popover, dayOfMs, msOfDay } from './controls'
import { Check, X } from './icons'

/** The task a field value belongs to: the Week field follows its dates. */
interface Task {
  id: string
  start_at: number | null
  due_at: number | null
}

interface Props {
  def: FieldDef
  value: unknown
  onChange: (v: unknown) => void
  /** The task's tracked time with subtasks, for formulas of tracked time. */
  trackedMs?: number
  task?: Task
}

const TEXT_TYPES = new Set(['text', 'short_text', 'url', 'email', 'phone'])
const NONE = '__none__'

const currencyOf = (def: FieldDef) => {
  const t = (def.config as { currency_type?: unknown } | null)?.currency_type
  return typeof t === 'string' ? t : 'EUR'
}

/**
 * The full-width value surface (ClickUp, owner point 13): plain at rest, a light rounded bar on
 * hover with a clear button at the far right, a complete teal ring while editing. The clear
 * button's space is always reserved so the value never jumps.
 */
function Shell({
  name,
  children,
  onClear,
  className,
}: {
  name: string
  children: ReactNode
  onClear?: () => void
  className?: string
}) {
  return (
    <div className={`fe-shell${className ? ` ${className}` : ''}${onClear ? ' clearable' : ''}`}>
      {children}
      {onClear && (
        <button
          type="button"
          className="fe-clear"
          aria-label={`Clear ${name}`}
          title="Clear"
          // Keep the focus (and an edit in progress) where it is until the click lands.
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClear}
        >
          <X size={12} />
        </button>
      )}
    </div>
  )
}

/**
 * A typed value (number, money, text): Enter or leaving commits a valid value, Escape cancels
 * the edit (the task stays open; a second Escape closes it).
 */
function InlineInput({
  def,
  shown,
  editText,
  parse,
  numeric,
  prefix,
  onCommit,
}: {
  def: FieldDef
  shown: string
  editText: string
  /** The typed text as a value; undefined when invalid (nothing is saved). */
  parse: (raw: string) => unknown
  numeric?: boolean
  prefix?: string
  onCommit: (v: unknown) => void
}) {
  // The typed text while editing; null shows the formatted value. The input is never remounted,
  // so focus (and its ring) stays put.
  const [text, setText] = useState<string | null>(null)
  const cancelled = useRef(false)
  return (
    <>
      {prefix && text !== null && <span className="fe-prefix">{prefix}</span>}
      <input
        aria-label={def.name}
        inputMode={numeric ? 'decimal' : undefined}
        className="fe-input"
        placeholder="–"
        value={text ?? shown}
        onChange={(e) => setText(e.target.value)}
        onFocus={() => setText(editText)}
        onBlur={(e) => {
          setText(null)
          if (cancelled.current) {
            cancelled.current = false
            return
          }
          const next = parse(e.target.value)
          if (next !== undefined) onCommit(next)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            e.nativeEvent.stopImmediatePropagation()
            cancelled.current = true
            e.currentTarget.blur()
          }
        }}
      />
    </>
  )
}

/** The Week field's automation, at the foot of its option list. */
function WeekFoot({ def, task, onDone }: { def: FieldDef; task: Task; onDone: () => void }) {
  const auto = autoWeekValue(def, task)
  const autoName =
    auto === null || auto === undefined
      ? null
      : (dropDownOptions(def).find((o) => o.orderindex === auto)?.name ?? null)
  if (isWeekAuto(def)) {
    if (!isWeekOverride(def, task.id)) {
      return (
        <p className="fe-week-note">
          {autoName ? 'Automatic: ISO week of the task date' : 'Automatic once the task has a date'}
        </p>
      )
    }
    return (
      <button
        type="button"
        className="pop-row fe-week-act"
        onClick={() => {
          onDone()
          void fieldAuto.restoreAutomaticWeek(task.id, def.id)
        }}
      >
        Use automatic week{autoName ? ` (${autoName})` : ''}
      </button>
    )
  }
  if (!canAutoWeek(def)) return null
  return (
    <button
      type="button"
      className="pop-row fe-week-act"
      onClick={() => {
        onDone()
        // Its toast, with Undo, comes from the undo stack.
        void fieldAuto.enableWeekAuto(def.id)
      }}
    >
      Auto-fill from task dates
    </button>
  )
}

/**
 * The value of one custom field in the task modal's properties grid (the label is the grid's):
 * empty shows `–` (a rating shows its dimmed icons), a click edits it; formulas are read-only.
 */
export function FieldEditor({ def, value, onChange, trackedMs = 0, task }: Props) {
  const [menu, setMenu] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const empty = value === null || value === undefined || value === ''
  const clear = empty ? undefined : () => onChange(null)
  switch (def.type) {
    case 'drop_down': {
      const sel = dropDownSelection(def, value)
      return (
        <Shell name={def.name} onClear={sel ? clear : undefined}>
          <button
            ref={anchor}
            type="button"
            className="fe-btn"
            aria-label={`${def.name}: ${sel?.name ?? 'empty'}`}
            aria-haspopup="listbox"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          >
            {sel ? (
              <span
                className={`chip label${sel.color ? '' : ' plain'}`}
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
              {task && <WeekFoot def={def} task={task} onDone={() => setMenu(false)} />}
            </Popover>
          )}
        </Shell>
      )
    }
    case 'labels': {
      const sel = new Set(Array.isArray(value) ? value.map(String) : [])
      const opts = labelOptions(def)
      const chosen = opts.filter((o) => sel.has(o.id))
      return (
        <Shell name={def.name} onClear={chosen.length ? clear : undefined}>
          <button
            ref={anchor}
            type="button"
            className="fe-btn chips"
            aria-label={`${def.name}: ${chosen.map((o) => o.label).join(', ') || 'empty'}`}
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
        </Shell>
      )
    }
    case 'number':
    case 'currency': {
      const n = toNumber(value)
      const money = def.type === 'currency'
      const shown =
        n === null
          ? ''
          : money
            ? formatMoney(Math.round(n * 100), currencyOf(def))
            : numberText(n, def)
      return (
        <Shell name={def.name} onClear={n === null ? undefined : clear} className="fe-typed">
          <InlineInput
            def={def}
            numeric
            prefix={money ? '€' : undefined}
            shown={shown}
            editText={n === null ? '' : String(n)}
            parse={(text) => {
              const raw = text.replace(/[€,\s]/g, '')
              const next = raw === '' ? null : Number(raw)
              if (next !== null && Number.isNaN(next)) return undefined
              return next === n ? undefined : next
            }}
            onCommit={onChange}
          />
        </Shell>
      )
    }
    case 'emoji':
    case 'rating': {
      const cur = toNumber(value) ?? 0
      const max = ratingMax(def)
      const glyph = emojiGlyph(def)
      // Icons only, like ClickUp: dimmed when empty, no dash and no "3/5".
      return (
        <Shell name={def.name} className="fe-rating">
          <div
            role="group"
            aria-label={cur > 0 ? `${def.name}: ${cur} of ${max}` : `${def.name}: not set`}
            className="stars"
          >
            {Array.from({ length: max }, (_, i) => i + 1).map((k) => (
              <button
                key={k}
                type="button"
                className={`star${k <= cur ? ' on' : ''}`}
                aria-label={k === cur ? `Clear ${def.name}` : `${k} of ${max}`}
                aria-pressed={k <= cur}
                title={k === cur ? 'Clear' : `${k} of ${max}`}
                onClick={() => onChange(k === cur ? null : k)}
              >
                {glyph}
              </button>
            ))}
          </div>
        </Shell>
      )
    }
    case 'checkbox':
      return (
        <Shell name={def.name} className="fe-checkbox">
          <label className="tp-check">
            <input
              type="checkbox"
              aria-label={def.name}
              checked={toBool(value)}
              onChange={(e) => onChange(e.target.checked)}
            />
          </label>
        </Shell>
      )
    case 'date': {
      const ms = toNumber(value)
      return (
        <Shell name={def.name} className="fe-date">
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
        </Shell>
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
        const text = (value as string | null) ?? ''
        return (
          <Shell name={def.name} onClear={clear} className="fe-typed">
            <InlineInput
              def={def}
              shown={text}
              editText={text}
              parse={(raw) => {
                const next = raw.trim() ? raw : null
                return next === (value ?? null) ? undefined : next
              }}
              onCommit={onChange}
            />
          </Shell>
        )
      }
      return (
        <span
          aria-label={def.name}
          className="tp-unsupported"
          title="This field type is not supported yet"
        >
          {empty ? '–' : JSON.stringify(value)}
        </span>
      )
  }
}
