export interface ToastAction {
  label: string
  run: () => void | Promise<void>
  /** Keyboard hint shown on desktop, e.g. "Ctrl Z". */
  keys?: string
}

export interface ToastInput {
  text: string
  /** The main action (design-system 15), e.g. Undo. */
  action?: ToastAction
  /** One optional second action beside it, e.g. Edit after an automatic change. */
  secondary?: ToastAction
  /** `error` is announced assertively. */
  tone?: 'info' | 'error'
}

export interface Toast extends ToastInput {
  id: number
}

/** Shown time: 5 s, or 8 s when the toast offers an action (design-system 15). */
export const toastDuration = (t: ToastInput) => (t.action ? 8000 : 5000)

/** One toast at a time: the newest replaces the old; it pauses while hovered. */
export function createToaster(clock: () => number = Date.now) {
  let cur: Toast | null = null
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let left = 0
  let since = 0
  const listeners = new Set<(t: Toast | null) => void>()
  const emit = () => listeners.forEach((l) => l(cur))
  const arm = (ms: number) => {
    clearTimeout(timer)
    left = ms
    since = clock()
    timer = setTimeout(() => dismiss(), ms)
  }
  function dismiss(id?: number) {
    if (!cur || (id !== undefined && id !== cur.id)) return
    clearTimeout(timer)
    cur = null
    emit()
  }
  return {
    show(t: ToastInput): number {
      cur = { ...t, id: ++seq }
      arm(toastDuration(t))
      emit()
      return cur.id
    },
    dismiss,
    current: () => cur,
    pause() {
      if (!cur) return
      clearTimeout(timer)
      left = Math.max(0, left - (clock() - since))
    },
    resume() {
      if (cur) arm(left)
    },
    /** Runs the current toast's action (or its secondary one) once and closes it. */
    async act(which: 'action' | 'secondary' = 'action') {
      const a = cur?.[which]
      dismiss()
      await a?.run()
    },
    subscribe(fn: (t: Toast | null) => void) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
  }
}

export type Toaster = ReturnType<typeof createToaster>

/** The app's toaster; `<ToastHost />` renders it. */
export const toaster = createToaster()

/** Shows a toast, replacing the current one; returns its id for `toaster.dismiss(id)`. */
export const showToast = (t: ToastInput) => toaster.show(t)
