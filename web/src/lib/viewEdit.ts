import type { Filter } from './listFilter'
import type { Sort, ViewCol } from './views'

/** A view's saved settings object (ClickUp's shape); unknown keys are kept as they are. */
export type Raw = Record<string, unknown>

const rec = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {})

export const asRaw = rec

export const setSorting = (raw: Raw, sorting: Sort[]): Raw => ({ ...raw, sorting })

export const setGrouping = (raw: Raw, field: string, dir: number): Raw => ({
  ...raw,
  grouping: { collapsed: [], ...rec(raw.grouping), field, dir },
})

/** Saves the filter rows and how they join (And or Or); `op` keeps the saved one when absent. */
export const setFilters = (raw: Raw, fields: Filter[], op?: 'AND' | 'OR'): Raw => ({
  ...raw,
  filters: {
    search: '',
    show_closed: false,
    op: 'AND',
    ...rec(raw.filters),
    fields,
    ...(op ? { op } : {}),
  },
})

/** Saves the columns in the order given (the Fields panel drag); unknown columns keep theirs. */
export function orderColumns(raw: Raw, shown: ViewCol[], order: string[]): Raw {
  const cols = columnsOf(raw, shown)
  const at = (f: unknown) => {
    const i = order.indexOf(String(f))
    return i < 0 ? order.length : i
  }
  const known = order.filter((f) => !cols.some((c) => c.field === f))
  const added = known.map((field) => ({ field, hidden: true, width: 0, calc: null }))
  return {
    ...raw,
    columns: [...cols, ...added]
      .map((c, i) => ({ c, i }))
      .sort((a, b) => at(a.c.field) - at(b.c.field) || a.i - b.i)
      .map((x) => x.c),
  }
}

export const setShowClosed = (raw: Raw, on: boolean): Raw => ({
  ...raw,
  filters: { fields: [], op: 'AND', search: '', ...rec(raw.filters), show_closed: on },
})

/** The saved columns, or `shown` (a view without saved columns derives them). */
const columnsOf = (raw: Raw, shown: ViewCol[]): Raw[] =>
  Array.isArray(raw.columns) && raw.columns.length
    ? raw.columns.map(rec)
    : shown.map((c) => ({ ...c }))

/**
 * Hides, shows, resizes or sets the calculation of a column; a column the view never saved
 * (a field shown from the chooser) is added at the end.
 */
export function setColumn(
  raw: Raw,
  shown: ViewCol[],
  field: string,
  patch: Partial<Pick<ViewCol, 'hidden' | 'calc' | 'width' | 'fixed'>>,
): Raw {
  const cols = columnsOf(raw, shown)
  const has = cols.some((c) => c.field === field)
  const added = { field, hidden: true, width: field.startsWith('cf:') ? 160 : 110, calc: null }
  return {
    ...raw,
    columns: (has ? cols : [...cols, added]).map((c) =>
      c.field === field ? { ...c, ...patch } : c,
    ),
  }
}

/** Moves a column right before `before` (the end when null), as a header drag does. */
export function placeColumn(raw: Raw, shown: ViewCol[], field: string, before: string | null): Raw {
  const cols = columnsOf(raw, shown)
  const col = cols.find((c) => c.field === field)
  if (!col || field === before) return raw
  const rest = cols.filter((c) => c !== col)
  const at = before === null ? -1 : rest.findIndex((c) => c.field === before)
  return {
    ...raw,
    columns: at < 0 ? [...rest, col] : [...rest.slice(0, at), col, ...rest.slice(at)],
  }
}

/** Sets view options kept under `settings` (show_subtasks, show_empty_statuses, ...). */
export const setOptions = (raw: Raw, patch: Raw): Raw => ({
  ...raw,
  settings: { ...rec(raw.settings), ...patch },
})

/** Moves a column to the start or the end of the view. */
export function moveColumn(raw: Raw, shown: ViewCol[], field: string, to: 'start' | 'end'): Raw {
  const cols = columnsOf(raw, shown)
  const col = cols.find((c) => c.field === field)
  if (!col) return raw
  const rest = cols.filter((c) => c !== col)
  return { ...raw, columns: to === 'start' ? [col, ...rest] : [...rest, col] }
}
