import { useEffect, useState, type CSSProperties, type KeyboardEventHandler } from 'react'

interface Props {
  value: string
  onCommit: (v: string) => void
  label: string
  type?: string
  multiline?: boolean
  className?: string
  placeholder?: string
  autoFocus?: boolean
  style?: CSSProperties
  onKeyDownCapture?: KeyboardEventHandler
}

/** Text control that edits a local draft and commits on blur or Enter. */
export function Draft({ value, onCommit, label, type = 'text', multiline, ...rest }: Props) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    if (draft !== value) onCommit(draft)
  }
  if (multiline) {
    return (
      <textarea
        aria-label={label}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        {...rest}
      />
    )
  }
  return (
    <input
      aria-label={label}
      type={type}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLElement).blur()}
      {...rest}
    />
  )
}
