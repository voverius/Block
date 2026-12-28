export type Action =
  | 'create-task'
  | 'palette'
  | 'help'
  | 'undo'
  | 'toggle-explorer'
  | 'go-calendar'
  | 'go-list'
  | 'cal-day'
  | 'cal-4days'
  | 'cal-week'
  | 'cal-month'
  | 'cal-next'
  | 'cal-prev'
  | 'cal-today'
  | 'cal-zoom-in'
  | 'cal-zoom-out'

export interface KeyInfo {
  key: string
  ctrl: boolean
  meta: boolean
  alt: boolean
  shift: boolean
  /** Focus is in an input, textarea, select or editable element. */
  editable: boolean
}

const PLAIN: Record<string, Action> = {
  t: 'create-task',
  d: 'cal-day',
  '4': 'cal-4days',
  w: 'cal-week',
  m: 'cal-month',
  arrowright: 'cal-next',
  j: 'cal-next',
  arrowleft: 'cal-prev',
  k: 'cal-prev',
  '.': 'cal-today',
  '+': 'cal-zoom-in',
  '=': 'cal-zoom-in',
  '-': 'cal-zoom-out',
  c: 'go-calendar',
  l: 'go-list',
  '?': 'help',
}

export function resolveShortcut(e: KeyInfo): Action | null {
  const key = e.key.toLowerCase()
  const mod = e.ctrl || e.meta
  if (mod && !e.alt) {
    if (key === 'k') return 'palette'
    if (e.editable) return null
    if (key === 'z' && !e.shift) return 'undo'
    if (key === '\\') return 'toggle-explorer'
    return null
  }
  if (e.editable || e.alt || mod) return null
  return PLAIN[key] ?? null
}

export function createBus() {
  const subs = new Set<(a: Action) => void>()
  return {
    emit: (a: Action) => subs.forEach((s) => s(a)),
    on(fn: (a: Action) => void) {
      subs.add(fn)
      return () => {
        subs.delete(fn)
      }
    },
  }
}

/** Calendar actions travel over this bus from the global key handler to the calendar. */
export const calendarBus = createBus()

/** Whether typing into `el` edits text: a field, a select or an editable element. */
export const isEditable = (el: Element | null | undefined): boolean =>
  !!el &&
  ((el as HTMLElement).isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) ||
    !!el.closest?.('[contenteditable=""], [contenteditable="true"]'))

/**
 * The key event as the shortcut table reads it. A key counts as typing when its target or the
 * focused element is editable, so single-key shortcuts never fire while a field has focus.
 */
export const keyInfo = (e: KeyboardEvent): KeyInfo => {
  const t = e.target as Element | null
  const active = typeof document === 'undefined' ? null : document.activeElement
  const editable = isEditable(t) || isEditable(active)
  return {
    key: e.key,
    ctrl: e.ctrlKey,
    meta: e.metaKey,
    alt: e.altKey,
    shift: e.shiftKey,
    editable,
  }
}

export const SHORTCUT_HELP: [string, string][] = [
  ['T', 'Create task'],
  ['Ctrl K', 'Search and jump'],
  ['?', 'Keyboard shortcuts'],
  ['D', 'Calendar: day'],
  ['4', 'Calendar: 4 days'],
  ['W', 'Calendar: week'],
  ['M', 'Calendar: month'],
  ['J / Right', 'Next period'],
  ['K / Left', 'Previous period'],
  ['.', 'Jump to today'],
  ['+ / -', 'Calendar: zoom in or out'],
  ['C', 'Calendar view'],
  ['L', 'List view'],
  ['Ctrl Z', 'Undo move, resize, delete'],
  ['Ctrl \\', 'Show or hide the spaces explorer'],
  ['Esc', 'Close'],
  ['Shift S', 'Task: status'],
  ['Shift D', 'Task: dates'],
  ['Shift T', 'Task: add subtask'],
  ['Shift .', 'Task: start or stop timer'],
  ['Ctrl Shift Up / Down', 'Task: previous or next task'],
  ['Alt Shift .', 'Start or stop the timer'],
  ['Alt Shift ,', 'Resume the last timer entry'],
]

/** Anything open above the page: shared layers (popovers, menus, sheets), dialogs, legacy ones. */
const LAYERS = '[data-layer], [role="dialog"], [role="alertdialog"], .overlay, .cm'

/** Whether a layer is open, so single-key shortcuts must not act on the page behind it. */
export const layerOpen = (root: { querySelector(sel: string): unknown }): boolean =>
  !!root.querySelector(LAYERS)
