import { useEffect, useId, useRef, useState } from 'react'
import { useSettings } from '../../data/settings'
import { Field } from './Field'
import { moveIndex } from './keys'
import { Popover } from './Popover'
import { parseTimeInput, timeOptions, timeText } from './dateText'

export interface TimeInputProps {
  label: string
  hideLabel?: boolean
  /** Minute of the day (0..1439); null when empty. */
  value: number | null
  onChange: (minutes: number | null) => void
  /** Optional fields may be emptied. */
  optional?: boolean
  error?: string | null
  /** With this, text that is no time stays in the field, and the form is told while it does. */
  onInvalid?: (invalid: boolean) => void
  disabled?: boolean
  className?: string
}

/**
 * The app's one time field (design-system 11): 88px, `14:30` or `2:30 pm` per Settings. Typing
 * takes `1430`, `14:30`, `2:30p`; a list of 15-minute steps opens on click or ↓, with the
 * current time (else the working-day start) active. Arrows move, Enter chooses, Escape closes
 * the list or reverts a draft.
 */
export function TimeInput({
  label,
  hideLabel,
  value,
  onChange,
  optional = false,
  error,
  onInvalid,
  disabled,
  className,
}: TimeInputProps) {
  const { timeFormat, workStart } = useSettings()
  const wrap = useRef<HTMLSpanElement>(null)
  const listId = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  const [open, setOpen] = useState(false)
  const typed = draft === null ? value : parseTimeInput(draft)
  const options = timeOptions(value)
  const nearest = (min: number | null) =>
    min === null
      ? -1
      : Math.max(
          0,
          options.findIndex((m) => m >= min),
        )
  const [active, setActive] = useState(-1)
  // An empty field's list opens at the start of the working day, not at 0:00.
  useEffect(() => {
    if (open) setActive(nearest(typed ?? workStart))
  }, [open, typed]) // eslint-disable-line react-hooks/exhaustive-deps
  const placed = useRef(false)
  useEffect(() => {
    if (!open) placed.current = false
    if (!open || active < 0) return
    // The first placement puts the active time at the top; later moves only keep it in view.
    const first = !placed.current
    placed.current = true
    document
      .getElementById(`${listId}-${active}`)
      ?.scrollIntoView({ block: first ? 'start' : 'nearest' })
  }, [open, active, listId])

  const choose = (min: number | null) => {
    onInvalid?.(false)
    setDraft(null)
    setBad(false)
    setOpen(false)
    if (min !== value) onChange(min)
  }
  const commit = () => {
    if (draft === null) return
    if (!draft.trim()) {
      if (optional) choose(null)
      else setDraft(null)
      return
    }
    const min = parseTimeInput(draft)
    if (min === null) {
      if (!onInvalid) setDraft(null)
      setBad(true)
    } else choose(min)
  }

  return (
    <Field
      label={label}
      hideLabel={hideLabel}
      error={error ?? (bad ? 'Use a time like 14:30 or 2:30 pm' : null)}
      className={className}
    >
      {({ id, errorId }) => (
        <span ref={wrap} className="ui-time-input">
          <input
            id={id}
            className={`ui-input${bad || error ? ' invalid' : ''}`}
            placeholder={timeFormat === '24h' ? 'h:mm' : 'h:mm am'}
            autoComplete="off"
            role="combobox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
            aria-describedby={errorId}
            aria-invalid={bad || !!error || undefined}
            data-keeps-escape={draft !== null ? '' : undefined}
            disabled={disabled}
            value={draft ?? (value === null ? '' : timeText(value, timeFormat))}
            onChange={(e) => {
              const text = e.target.value
              setDraft(text)
              setBad(false)
              onInvalid?.(!!text.trim() && parseTimeInput(text) === null)
            }}
            onClick={() => setOpen(true)}
            onBlur={(e) => {
              if (!wrap.current?.contains(e.relatedTarget)) commit()
            }}
            onKeyDown={(e) => {
              const next = open ? moveIndex(active, e.key, options.length, () => false) : null
              if (next !== null) {
                e.preventDefault()
                setActive(next)
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setOpen(true)
              } else if (e.key === 'Enter') {
                e.preventDefault()
                if (draft !== null) commit()
                else if (open && active >= 0) choose(options[active]!)
              } else if (e.key === 'Escape' && draft !== null) {
                e.preventDefault()
                setDraft(null)
                setBad(false)
                onInvalid?.(false)
              } else if (e.key === 'Tab') setOpen(false)
            }}
          />
          {open && (
            <Popover
              anchor={wrap}
              label={label}
              onClose={() => setOpen(false)}
              autoFocus={false}
              role="listbox"
              className="ui-time-pop"
            >
              <div id={listId} className="ui-option-list" role="listbox" aria-label={label}>
                {options.map((m, i) => (
                  <div
                    key={m}
                    id={`${listId}-${i}`}
                    role="option"
                    aria-selected={m === value}
                    className={`cm-item${i === active ? ' on' : ''}`}
                    onMouseEnter={() => setActive(i)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(m)}
                  >
                    <span className="cm-label">{timeText(m, timeFormat)}</span>
                  </div>
                ))}
              </div>
            </Popover>
          )}
        </span>
      )}
    </Field>
  )
}
