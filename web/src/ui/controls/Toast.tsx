import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { isTouch } from '../../lib/touch'
import { toaster, type Toaster } from './toastStore'

/** The name apart from what happened to it, so a narrow page can cut the name alone. */
function parts(text: string) {
  const [, name, what] = /^(.*)( (?:added|deleted|removed)\b.*)$/s.exec(text) ?? []
  if (!name) return text
  return (
    <>
      <span className="ui-toast-name">{name}</span>
      {what}
    </>
  )
}

/**
 * Renders the toasts (design-system 15): a stack at the bottom centre, newest at the bottom,
 * each with an action and at most one secondary action, paused while hovered. Mount once at the
 * app root; show toasts with `showToast`.
 */
export function ToastHost({ store = toaster }: { store?: Toaster }) {
  const list = useSyncExternalStore(store.subscribe, store.list)
  const stack = useRef<HTMLDivElement>(null)
  // The room a page leaves for the toasts, where it leaves any.
  useLayoutEffect(() => {
    const height = stack.current?.offsetHeight
    if (!height) return
    document.body.style.setProperty('--toast-room', `${height + 16}px`)
    return () => void document.body.style.removeProperty('--toast-room')
  }, [list])
  if (list.length === 0) return null
  return (
    <div className="toast-stack" ref={stack}>
      {list.map((t) => (
        <div
          key={t.id}
          className="toast ui-toast"
          role={t.tone === 'error' ? 'alert' : 'status'}
          onMouseEnter={() => store.pause(t.id)}
          onMouseLeave={() => store.resume(t.id)}
        >
          <span className="ui-toast-text">{parts(t.text)}</span>
          {t.action && (
            <button
              type="button"
              className="link ui-toast-action"
              onClick={() => void store.act('action', t.id)}
            >
              {t.action.label}
              {t.action.keys && !isTouch() && <kbd className="toast-kbd">{t.action.keys}</kbd>}
            </button>
          )}
          {t.secondary && (
            <button
              type="button"
              className="link ui-toast-action"
              onClick={() => void store.act('secondary', t.id)}
            >
              {t.secondary.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
