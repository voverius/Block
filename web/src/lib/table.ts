/** Sorting of the shared DataTable (design-r8 A, Tables). */

export type SortDir = 'asc' | 'desc'
export interface SortState {
  key: string
  dir: SortDir
}
export type ColumnKind = 'number' | 'date' | 'text'

/** The first click sorts numbers and dates descending, text ascending; the second reverses. */
export function nextSort(cur: SortState | null, key: string, kind: ColumnKind): SortState {
  if (cur?.key === key) return { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' }
  return { key, dir: kind === 'text' ? 'asc' : 'desc' }
}

type Cell = string | number | null | undefined

const compare = (a: Cell, b: Cell): number =>
  typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true })

/**
 * Rows in the chosen order, a stable sort with empty values last either way. Total rows are
 * always last, in their given order, whatever the sort.
 */
export function sortRows<R>(
  rows: readonly R[],
  sort: SortState | null,
  value: (row: R, key: string) => Cell,
  isTotal: (row: R) => boolean = () => false,
): R[] {
  const body = rows.filter((r) => !isTotal(r))
  const totals = rows.filter(isTotal)
  if (!sort) return [...body, ...totals]
  const sign = sort.dir === 'asc' ? 1 : -1
  const empty = (v: Cell) => v === null || v === undefined || v === ''
  const sorted = body
    .map((row, i) => ({ row, i, v: value(row, sort.key) }))
    .sort((a, b) => {
      if (empty(a.v) || empty(b.v))
        return empty(a.v) === empty(b.v) ? a.i - b.i : empty(a.v) ? 1 : -1
      return sign * compare(a.v, b.v) || a.i - b.i
    })
    .map((x) => x.row)
  return [...sorted, ...totals]
}
