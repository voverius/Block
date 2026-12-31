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

/** Most toasts on screen at once; a fourth pushes the oldest out. */
export const MAX_TOASTS = 3

/** The sports and food pages show one toast at a time. */
export const onSportsPage = () =>
  typeof document !== 'undefined' && document.body.classList.contains('sp-page')

/**
 * Toasts stack (newest last, at most `MAX_TOASTS`), each with its own timer, so a second toast
 * never takes away another one's Undo. A toast pauses while hovered.
 */
export function createToaster(clock: () => number = Date.now, single = onSportsPage) {
  interface Live {
    toast: Toast
    timer?: ReturnType<typeof setTimeout>
    left: number
    since: number
  }
  let live: Live[] = []
  let items: Toast[] = []
  let seq = 0
  const listeners = new Set<(t: Toast | null) => void>()
  const emit = () => {
    items = live.map((l) => l.toast)
    const top = items.at(-1) ?? null
    listeners.forEach((l) => l(top))
  }
  const arm = (l: Live, ms: number) => {
    clearTimeout(l.timer)
    l.left = ms
    l.since = clock()
    l.timer = setTimeout(() => dismiss(l.toast.id), ms)
  }
  /** Closes the toast `id`, or the newest one without an id. */
  function dismiss(id?: number) {
    const target = id === undefined ? live.at(-1) : live.find((l) => l.toast.id === id)
    if (!target) return
    clearTimeout(target.timer)
    live = live.filter((l) => l !== target)
    emit()
  }
  return {
    show(t: ToastInput): number {
      const l: Live = { toast: { ...t, id: ++seq }, left: 0, since: 0 }
      live.push(l)
      while (live.length > (single() ? 1 : MAX_TOASTS)) {
        clearTimeout(live.shift()?.timer)
      }
      arm(l, toastDuration(t))
      emit()
      return l.toast.id
    },
    dismiss,
    /** The newest toast. */
    current: () => items.at(-1) ?? null,
    /** Every toast on screen, oldest first (the same array until something changes). */
    list: () => items,
    pause(id?: number) {
      for (const l of live) {
        if (id !== undefined && l.toast.id !== id) continue
        clearTimeout(l.timer)
        l.left = Math.max(0, l.left - (clock() - l.since))
      }
    },
    resume(id?: number) {
      for (const l of live) if (id === undefined || l.toast.id === id) arm(l, l.left)
    },
    /** Runs a toast's action (or its secondary one; the newest toast by default) and closes it. */
    async act(which: 'action' | 'secondary' = 'action', id?: number) {
      const target = id === undefined ? live.at(-1) : live.find((l) => l.toast.id === id)
      const a = target?.toast[which]
      if (target) dismiss(target.toast.id)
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

/** Shows a toast above the others; returns its id for `toaster.dismiss(id)`. */
export const showToast = (t: ToastInput) => toaster.show(t)
