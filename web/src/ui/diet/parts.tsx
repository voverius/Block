/** What the Diet page's sheets share: the frame with its X and bin, and a number field. */
import type { ReactNode } from 'react'
import { Field, IconButton, Sheet } from '../controls'
import { Trash2 } from '../icons'
import { useColumns } from '../room'
import './diet.css'
import { lateBy, resultLine } from './text'

export function DietSheetFrame({
  title,
  onClose,
  onDelete,
  deleteLabel = 'Delete',
  children,
}: {
  title: string
  onClose: () => void
  /** A red bin beside the X. */
  onDelete?: () => void
  deleteLabel?: string
  children: ReactNode
}) {
  const wide = useColumns() > 1
  return (
    <Sheet
      label={title}
      title={title}
      onClose={onClose}
      closeX
      className={wide ? 'dt-sheet fd-dialog' : 'dt-sheet'}
    >
      {onDelete && (
        <IconButton
          className="ui-dialog-bin dt-bin"
          label={deleteLabel}
          icon={<Trash2 size={20} />}
          onClick={onDelete}
        />
      )}
      <div className="sp fd-add">{children}</div>
    </Sheet>
  )
}

export function NumberField({
  label,
  value,
  onChange,
  error,
  placeholder,
  muted,
}: {
  label: string
  value: string
  onChange: (text: string) => void
  error?: string | null
  placeholder?: string
  /** Worked out from another field, not typed. */
  muted?: boolean
}) {
  return (
    <Field label={label} error={error}>
      {({ id, errorId }) => (
        <input
          id={id}
          className={`ui-input${error ? ' invalid' : muted ? ' dt-derived' : ''}`}
          inputMode="decimal"
          value={value}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={errorId}
          onFocus={(e) => e.target.select()}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  )
}

export function Chips<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T | null
  options: { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <div className="fd-chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** The reach day, with how late it is; the card and the goal sheet say the same. */
export function ResultLine(at: Parameters<typeof resultLine>[0]) {
  const late = lateBy(at.by, at.reached)
  return (
    <>
      {resultLine(at)}
      {late && (
        <>
          , <span className="dt-late">{late}</span>
        </>
      )}
    </>
  )
}
