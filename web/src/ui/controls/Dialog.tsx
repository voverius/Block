import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useIsMobile } from '../../app'
import { isTouch } from '../../lib/touch'
import { Button } from './Button'
import { FOCUSABLE, trapTab, useFocusReturn, useLayer } from './layers'

export interface DialogAction {
  label: string
  /** Runs on the button and on Enter in a single-line field. */
  onSubmit: () => void
  /** Saving: the button shows a spinner and is disabled. */
  pending?: boolean
  disabled?: boolean
  /** A destructive confirm (danger fill). */
  danger?: boolean
}

export interface DialogProps {
  title: string
  onClose: () => void
  children: ReactNode
  /** The one primary action, right of Cancel. */
  primary?: DialogAction
  cancelLabel?: string
  /** Unsaved edits: closing asks "Discard changes?" first. */
  dirty?: boolean
  /** A failed save: the line under the footer, with Retry when given. */
  error?: string | null
  onRetry?: () => void
  /** 480px (default) or 400px for a confirmation. */
  size?: 'default' | 'confirm'
  className?: string
}

/**
 * Generic dialog (design-system 13–14): a 480px panel with a title, a body and a footer with
 * Cancel and one primary; a full-height sheet with a sticky header on phones. Escape, a scrim
 * press, Android Back and Cancel all close it, asking "Discard changes?" while it is `dirty`.
 */
export function Dialog({
  title,
  onClose,
  children,
  primary,
  cancelLabel = 'Cancel',
  dirty = false,
  error,
  onRetry,
  size = 'default',
  className,
}: DialogProps) {
  const phone = useIsMobile()
  const ref = useRef<HTMLFormElement>(null)
  const [asking, setAsking] = useState(false)
  const request = () => {
    if (dirty) {
      setAsking(true)
      return false
    }
    onClose()
  }
  useLayer({
    ref,
    onEscape: request,
    onOutside: request,
    onBack: request,
    active: !asking,
  })
  useFocusReturn(ref)
  useEffect(() => {
    if (isTouch()) {
      ref.current?.focus({ preventScroll: true })
      return
    }
    const body = ref.current?.querySelector('.ui-dialog-body')
    const first = body?.querySelector<HTMLElement>(FOCUSABLE) ?? ref.current
    first?.focus({ preventScroll: true })
  }, [])

  const submit = primary && !primary.disabled && !primary.pending ? primary.onSubmit : undefined
  const primaryButton = primary && (
    <Button
      type="submit"
      variant={primary.danger ? 'danger' : 'primary'}
      pending={primary.pending}
      disabled={primary.disabled}
    >
      {primary.pending ? 'Saving…' : primary.label}
    </Button>
  )
  const cancel = (
    <Button variant="ghost" onClick={request}>
      {cancelLabel}
    </Button>
  )
  return createPortal(
    <div className="ui-dialog-scrim">
      <form
        ref={ref}
        className={['ui-dialog', size, phone ? 'phone' : '', className].filter(Boolean).join(' ')}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-layer=""
        tabIndex={-1}
        noValidate
        onKeyDown={(e) => ref.current && trapTab(e, ref.current)}
        onSubmit={(e) => {
          e.preventDefault()
          submit?.()
        }}
      >
        {phone ? (
          <header className="ui-dialog-head">
            {cancel}
            <h2 className="ui-dialog-title">{title}</h2>
            {primaryButton ?? <span />}
          </header>
        ) : (
          <header className="ui-dialog-head">
            <h2 className="ui-dialog-title">{title}</h2>
          </header>
        )}
        <div className="ui-dialog-body">{children}</div>
        {!phone && (
          <footer className="ui-dialog-foot">
            {cancel}
            {primaryButton}
          </footer>
        )}
        {error && (
          <p className="ui-dialog-error" role="alert">
            {error}
            {onRetry && (
              <button type="button" className="link ui-accent-link" onClick={onRetry}>
                Retry
              </button>
            )}
          </p>
        )}
      </form>
      {asking && (
        <ConfirmDialog
          title="Discard changes?"
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          cancelIsPrimary
          onConfirm={() => {
            setAsking(false)
            onClose()
          }}
          onCancel={() => setAsking(false)}
        />
      )}
    </div>,
    document.body,
  )
}

interface ConfirmProps {
  title: string
  message?: ReactNode
  confirmLabel: string
  cancelLabel?: string
  /** Destructive confirm (danger fill). */
  danger?: boolean
  /** The safe choice is the primary, e.g. "Keep editing" (design-system 14). */
  cancelIsPrimary?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** A 400px confirmation: Escape, scrim and Android Back cancel. */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  danger,
  cancelIsPrimary,
  onConfirm,
  onCancel,
}: ConfirmProps) {
  const ref = useRef<HTMLDivElement>(null)
  useLayer({ ref, onEscape: onCancel, onOutside: onCancel, onBack: onCancel })
  useFocusReturn(ref)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('.btn.primary, .btn.danger')?.focus()
  }, [])
  return createPortal(
    <div className="ui-dialog-scrim">
      <div
        ref={ref}
        className="ui-dialog confirm"
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        data-layer=""
        onKeyDown={(e) => ref.current && trapTab(e, ref.current)}
      >
        <header className="ui-dialog-head">
          <h2 className="ui-dialog-title">{title}</h2>
        </header>
        {message && <div className="ui-dialog-body">{message}</div>}
        <footer className="ui-dialog-foot">
          {cancelIsPrimary ? (
            <>
              <Button variant={danger ? 'danger' : 'ghost'} onClick={onConfirm}>
                {confirmLabel}
              </Button>
              <Button variant="primary" onClick={onCancel}>
                {cancelLabel}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={onCancel}>
                {cancelLabel}
              </Button>
              <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>
                {confirmLabel}
              </Button>
            </>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  )
}
