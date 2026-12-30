import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { rankMatches } from '../../lib/match'
import { ChevronDown } from '../icons'
import { Field } from './Field'
import { moveIndex } from './keys'
import { Popover } from './Popover'

export interface SelectOption<T extends string = string> {
  value: T
  label: string
  /** Colour dot before the label (space, list, category). */
  dot?: string
  icon?: ReactNode
  /** Right-aligned secondary text. */
  hint?: string
  disabled?: boolean
  /** A heading over this option and the ones after it that name the same. */
  group?: string
}

export interface SelectProps<T extends string = string> {
  label: string
  /** Keeps the label for screen readers only. */
  hideLabel?: boolean
  value: T | null
  options: SelectOption<T>[]
  onChange: (value: T) => void
  placeholder?: string
  /** A search field above the list; on by default from 9 options. */
  searchable?: boolean
  error?: string | null
  disabled?: boolean
  className?: string
}

/**
 * The app's only select (design-system 11): a 32px trigger that opens a searchable option
 * list (a sheet on phones). Enter, Space or ↓ opens it, arrows move, Enter chooses,
 * Escape closes; focus returns to the trigger.
 */
export function Select<T extends string = string>({
  label,
  hideLabel,
  value,
  options,
  onChange,
  placeholder = 'Choose',
  searchable,
  error,
  disabled,
  className,
}: SelectProps<T>) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const current = options.find((o) => o.value === value)
  return (
    <Field label={label} hideLabel={hideLabel} error={error} className={className}>
      {({ id, errorId, labelId }) => (
        <>
          <button
            ref={trigger}
            id={id}
            type="button"
            className={`ui-input ui-select${error ? ' invalid' : ''}`}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-labelledby={`${labelId} ${id}`}
            aria-describedby={errorId}
            disabled={disabled}
            onClick={() => setOpen(!open)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setOpen(true)
              }
            }}
          >
            {current?.dot && <span className="cm-dot" style={{ background: current.dot }} />}
            {current?.icon}
            <span className={current ? 'ui-select-value' : 'ui-select-value placeholder'}>
              {current?.label ?? placeholder}
            </span>
            <ChevronDown size={14} className="ui-select-caret" aria-hidden="true" />
          </button>
          {open && (
            <Popover
              anchor={trigger}
              label={label}
              onClose={() => setOpen(false)}
              className="ui-select-pop"
              role="dialog"
            >
              <OptionList
                label={label}
                options={options}
                value={value}
                searchable={searchable ?? options.length > 8}
                onPick={(v) => {
                  setOpen(false)
                  onChange(v)
                }}
              />
            </Popover>
          )}
        </>
      )}
    </Field>
  )
}

/**
 * Searchable single-choice list, usable on its own inside any popover or sheet. Focus stays in
 * the search field (or the list) while the arrows move the active option.
 */
export function OptionList<T extends string>({
  label,
  options,
  value,
  searchable = true,
  onPick,
}: {
  label: string
  options: SelectOption<T>[]
  value: T | null
  searchable?: boolean
  onPick: (value: T) => void
}) {
  const listId = useId()
  const [q, setQ] = useState('')
  const found = q.trim() ? rankMatches(q, options, (o) => o.label) : options
  // Matches come best first: each group stays together, in the order of its best match.
  const groups = [...new Set(found.map((o) => o.group))]
  const shown =
    groups.length > 1 ? groups.flatMap((g) => found.filter((o) => o.group === g)) : found
  const selected = shown.findIndex((o) => o.value === value)
  const [active, setActive] = useState(selected)
  const at = Math.min(active, shown.length - 1)
  const optionId = (i: number) => `${listId}-${i}`
  const listRef = useRef<HTMLDivElement>(null)
  // Without a search field the list itself takes focus once it is shown.
  useEffect(() => {
    if (searchable) return
    const t = setTimeout(() => listRef.current?.focus())
    return () => clearTimeout(t)
  }, [searchable])
  const onKeyDown = (e: React.KeyboardEvent) => {
    const next = moveIndex(at, e.key, shown.length, (i) => !!shown[i]?.disabled)
    if (next !== null) {
      e.preventDefault()
      setActive(next)
      document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter' || (e.key === ' ' && !searchable)) {
      e.preventDefault()
      const o = shown[at]
      if (o && !o.disabled) onPick(o.value)
    }
  }
  return (
    <div className="ui-options">
      {searchable && (
        <input
          type="search"
          className="ui-input"
          placeholder="Search"
          aria-label={`Search ${label.toLowerCase()}`}
          aria-controls={listId}
          aria-activedescendant={at >= 0 ? optionId(at) : undefined}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
        />
      )}
      <div
        id={listId}
        className="ui-option-list"
        role="listbox"
        aria-label={label}
        tabIndex={searchable ? -1 : 0}
        aria-activedescendant={!searchable && at >= 0 ? optionId(at) : undefined}
        onKeyDown={searchable ? undefined : onKeyDown}
        ref={listRef}
      >
        {shown.map((o, i) => (
          <Fragment key={o.value}>
            {o.group && o.group !== shown[i - 1]?.group && (
              <p className="ui-option-group">{o.group}</p>
            )}
            <div
              id={optionId(i)}
              role="option"
              aria-selected={o.value === value}
              aria-disabled={o.disabled || undefined}
              className={`cm-item${i === at ? ' on' : ''}${o.value === value ? ' cur' : ''}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => !o.disabled && onPick(o.value)}
            >
              {o.icon && <span className="cm-icon">{o.icon}</span>}
              {o.dot && <span className="cm-dot" style={{ background: o.dot }} />}
              <span className="cm-label">{o.label}</span>
              {o.hint && <span className="cm-hint">{o.hint}</span>}
            </div>
          </Fragment>
        ))}
        {!shown.length && <p className="ui-empty-line">No matches</p>}
      </div>
    </div>
  )
}
