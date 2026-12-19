import { useEffect, useState, type CSSProperties, type KeyboardEventHandler } from 'react'
import { SlashField, inSlash, type SlashConfig } from './SlashField'

interface Props {
  value: string
  onCommit: (v: string) => void
  label: string
  type?: string
  multiline?: boolean
  /** A multiline field whose Enter still commits: a wrapping one-line value (a task title). */
  wrap?: boolean
  className?: string
  placeholder?: string
  autoFocus?: boolean
  style?: CSSProperties
  onKeyDownCapture?: KeyboardEventHandler
  /** Adds the "/" command menu. */
  slash?: SlashConfig
}

/** Text control that edits a local draft and commits on blur or Enter. */
export function Draft({
  value,
  onCommit,
  label,
  type = 'text',
  multiline: ml,
  wrap,
  slash,
  ...rest
}: Props) {
  const multiline = ml || wrap
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    if (draft !== value) onCommit(draft)
  }
  // Focus moving into the slash menu or its pickers is not leaving the field.
  const blur = (e: { relatedTarget: EventTarget | null }) => {
    if (!inSlash(e.relatedTarget)) commit()
  }
  if (slash) {
    return (
      <SlashField
        aria-label={label}
        slash={slash}
        multiline={multiline}
        value={draft}
        onValueChange={setDraft}
        onBlur={blur}
        onKeyDown={(e) => {
          if (e.defaultPrevented) return
          if (e.key === 'Enter' && (!multiline || wrap || e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            e.currentTarget.blur()
          }
        }}
        {...rest}
      />
    )
  }
  if (multiline) {
    return (
      <textarea
        aria-label={label}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === 'Enter' && e.currentTarget.blur()}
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
