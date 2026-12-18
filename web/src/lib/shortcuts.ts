export type Action =
  | 'create-task'
  | 'palette'
  | 'help'
  | 'undo'
  | 'toggle-sidebar'
  | 'clear-scope'
  | 'go-calendar'
  | 'go-list'
  | 'cal-day'
  | 'cal-4days'
  | 'cal-week'
  | 'cal-month'
  | 'cal-next'
  | 'cal-prev'
  | 'cal-today'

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
  c: 'go-calendar',
  l: 'go-list',
  '-': 'clear-scope',
  '?': 'help',
}

export function resolveShortcut(e: KeyInfo): Action | null {
  const key = e.key.toLowerCase()
  const mod = e.ctrl || e.meta
  if (mod && !e.alt) {
    if (key === 'k') return 'palette'
    if (e.editable) return null
    if (key === 'z' && !e.shift) return 'undo'
    if (key === '\\') return 'toggle-sidebar'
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

export const keyInfo = (e: KeyboardEvent): KeyInfo => {
  const t = e.target as HTMLElement | null
  const editable =
    !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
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
  ['C', 'Calendar view'],
  ['L', 'List view'],
  ['-', 'Clear sidebar scope'],
  ['Ctrl Z', 'Undo move, resize, delete'],
  ['Ctrl \\', 'Show or hide sidebar'],
  ['Esc', 'Close'],
  ['Shift S', 'Task: status'],
  ['Shift D', 'Task: dates'],
  ['Shift L', 'Task: tags'],
  ['Shift T', 'Task: add subtask'],
  ['Shift .', 'Task: start or stop timer'],
  ['Ctrl Shift Up / Down', 'Task: previous or next task'],
  ['Alt Shift .', 'Start or stop the timer'],
  ['Alt Shift ,', 'Resume the last timer entry'],
]
