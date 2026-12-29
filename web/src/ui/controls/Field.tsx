import { useId, type ReactNode } from 'react'

interface FieldProps {
  label: string
  /** The label stays for screen readers only (an `aria-label` on the control). */
  hideLabel?: boolean
  error?: string | null
  className?: string
  /** Renders the control with the ids the label and error line point at. */
  children: (ids: { id: string; errorId?: string; labelId: string }) => ReactNode
}

/** A labelled control with its 12px error line (design-system 11). */
export function Field({ label, hideLabel, error, className, children }: FieldProps) {
  const id = useId()
  const errorId = error ? `${id}-err` : undefined
  return (
    <div className={['ui-field', className].filter(Boolean).join(' ')}>
      <label
        htmlFor={id}
        id={`${id}-label`}
        className={hideLabel ? 'ui-field-label sr-only' : 'ui-field-label'}
      >
        {label}
      </label>
      {children({ id, errorId, labelId: `${id}-label` })}
      {error && (
        <span id={errorId} className="ui-field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}
