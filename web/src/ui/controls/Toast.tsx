import { useSyncExternalStore } from 'react'
import { isTouch } from '../../lib/touch'
import { toaster, type Toaster } from './toastStore'

/**
 * Renders the one current toast (design-system 15): bottom centre, an action and at most one
 * secondary action, paused
 * while hovered. Mount once at the app root; show toasts with `showToast`.
 */
export function ToastHost({ store = toaster }: { store?: Toaster }) {
  const t = useSyncExternalStore(store.subscribe, store.current)
  if (!t) return null
  return (
    <div
      key={t.id}
      className="toast ui-toast"
      role={t.tone === 'error' ? 'alert' : 'status'}
      onMouseEnter={store.pause}
      onMouseLeave={store.resume}
    >
      <span className="ui-toast-text">{t.text}</span>
      {t.action && (
        <button type="button" className="link ui-toast-action" onClick={() => void store.act()}>
          {t.action.label}
          {t.action.keys && !isTouch() && <kbd className="toast-kbd">{t.action.keys}</kbd>}
        </button>
      )}
      {t.secondary && (
        <button
          type="button"
          className="link ui-toast-action"
          onClick={() => void store.act('secondary')}
        >
          {t.secondary.label}
        </button>
      )}
    </div>
  )
}
