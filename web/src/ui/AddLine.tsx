import { useState } from 'react'

interface Props {
  label: string
  button: string
  onAdd: (name: string) => Promise<unknown>
  autoFocus?: boolean
  onDone?: () => void
}

/** One-line add form: Enter adds and keeps focus for the next entry, Esc leaves. */
export function AddLine({ label, button, onAdd, autoFocus, onDone }: Props) {
  const [v, setV] = useState('')
  return (
    <form className="addline" onSubmit={(e) => {
      e.preventDefault()
      if (v.trim()) void onAdd(v.trim()).then(() => setV(''))
    }}>
      <input aria-label={label} placeholder={label} value={v} autoFocus={autoFocus}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && onDone) { e.stopPropagation(); e.preventDefault(); onDone() }
        }} />
      <button className="btn" type="submit">{button}</button>
    </form>
  )
}
