import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { splitPaste } from '../lib/slash'

interface Props {
  label: string
  button: string
  onAdd: (name: string) => Promise<unknown>
  autoFocus?: boolean
  onDone?: () => void
  /** Renders as a ClickUp action row: icon, borderless field, button once there is text. */
  icon?: ReactNode
  /** Keys before the defaults, e.g. Tab to nest a checklist item. */
  onKey?: (e: KeyboardEvent<HTMLInputElement>) => void
}

/** One-line add form: Enter adds and keeps focus for the next entry, Esc leaves. */
export function AddLine({ label, button, onAdd, autoFocus, onDone, icon, onKey }: Props) {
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
        onPaste={(e) => {
          // Several pasted lines make one entry each.
          const lines = splitPaste(e.clipboardData.getData('text'))
          if (!lines) return
          e.preventDefault()
          void lines.reduce<Promise<unknown>>((p, l) => p.then(() => onAdd(l)), Promise.resolve())
        }}
        onKeyDown={(e) => {
          onKey?.(e)
          if (e.defaultPrevented) return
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
