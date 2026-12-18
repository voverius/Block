import { useState, type ReactNode } from 'react'

interface Props {
  label: string
  button: string
  onAdd: (name: string) => Promise<unknown>
  autoFocus?: boolean
  onDone?: () => void
  /** Renders as a ClickUp action row: icon, borderless field, button once there is text. */
  icon?: ReactNode
}

/** One-line add form: Enter adds and keeps focus for the next entry, Esc leaves. */
export function AddLine({ label, button, onAdd, autoFocus, onDone, icon }: Props) {
  const [v, setV] = useState('')
  return (
    <form
      className={icon ? 'addline action-row' : 'addline'}
      onSubmit={(e) => {
        e.preventDefault()
        if (v.trim()) void onAdd(v.trim()).then(() => setV(''))
      }}
    >
      {icon}
      <input
        aria-label={label}
        placeholder={label}
        value={v}
        autoFocus={autoFocus}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && onDone) {
            e.stopPropagation()
            e.preventDefault()
            onDone()
          }
        }}
      />
      {(!icon || v.trim()) && (
        <button className="btn" type="submit">
          {button}
        </button>
      )}
    </form>
  )
}
