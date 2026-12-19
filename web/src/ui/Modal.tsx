import { useEffect, useRef, type ReactNode } from 'react'

interface Props {
  title: string
  onClose: () => void
  children: ReactNode
  /** Extra class on the dialog, e.g. `task-modal` for the task view. */
  className?: string
}

export function Modal({ title, onClose, children, className }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Leave through blur so an open text field commits its draft (autosave).
    const close = () => {
      const active = document.activeElement
      if (active instanceof HTMLElement && ref.current?.contains(active)) active.blur()
      onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        close()
      }
    }
    document.addEventListener('keydown', onKey)
    ref.current?.focus()
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        onClose()
      }}
    >
      <div
        className={className ? `modal ${className}` : 'modal'}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={ref}
      >
        {children}
      </div>
    </div>
  )
}
