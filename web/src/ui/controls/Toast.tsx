import { useSyncExternalStore } from 'react'
import { isTouch } from '../../lib/touch'
import { toaster, type Toaster } from './toastStore'

/**
 * Renders the toasts (design-system 15): a stack at the bottom centre, newest at the bottom,
 * each with an action and at most one secondary action, paused while hovered. Mount once at the
 * app root; show toasts with `showToast`.
 */
export function ToastHost({ store = toaster }: { store?: Toaster }) {
  const list = useSyncExternalStore(store.subscribe, store.list)
  if (list.length === 0) return null
  return (
    <div className="toast-stack">
      {list.map((t) => (
        <div
          key={t.id}
          className="toast ui-toast"
          role={t.tone === 'error' ? 'alert' : 'status'}
          onMouseEnter={() => store.pause(t.id)}
          onMouseLeave={() => store.resume(t.id)}
        >
          <span className="ui-toast-text">{t.text}</span>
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
