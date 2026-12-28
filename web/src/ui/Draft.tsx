import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type KeyboardEventHandler,
} from 'react'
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
  /** Escape drops the draft and leaves the field (the dialog stays open), calling this. */
  onCancel?: () => void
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
  onCancel,
  ...rest
}: Props) {
  const multiline = ml || wrap
  const [draft, setDraft] = useState(value)
  const cancelled = useRef(false)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false
      return
    }
    if (draft !== value) onCommit(draft)
  }
  // Focus moving into the slash menu or its pickers is not leaving the field.
  const blur = (e: { relatedTarget: EventTarget | null }) => {
    if (!inSlash(e.relatedTarget)) commit()
  }
  /** Escape (when `onCancel` is given): the first press cancels the edit, not the dialog. */
  const escape = (e: KeyboardEvent<HTMLElement>) => {
    if (!onCancel || e.key !== 'Escape' || e.defaultPrevented) return false
    e.preventDefault()
    e.stopPropagation()
    e.nativeEvent.stopImmediatePropagation()
    cancelled.current = true
    setDraft(value)
    e.currentTarget.blur()
    onCancel()
    return true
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
          if (e.defaultPrevented || escape(e)) return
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
        onKeyDown={(e) => {
          if (escape(e)) return
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') e.currentTarget.blur()
        }}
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
      onKeyDown={(e) => {
        if (escape(e)) return
        if (e.key === 'Enter') (e.target as HTMLElement).blur()
      }}
      {...rest}
    />
  )
}
