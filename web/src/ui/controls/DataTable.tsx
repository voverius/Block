import { useMemo, type ReactNode } from 'react'
import { usePersisted } from '../../app'
import { nextSort, sortRows, type ColumnKind, type SortState } from '../../lib/table'
import { ArrowDown, ArrowUp } from '../icons'

export interface DataColumn<R> {
  key: string
  label: string
  /** Numbers and dates sort descending first and align right; text sorts ascending first. */
  kind: ColumnKind
  /** The sort value; also the cell text unless `render` is given. */
  value: (row: R) => string | number | null
  render?: (row: R) => ReactNode
  /** Off for a column without data (e.g. actions). */
  sortable?: boolean
  /** The current period's column (this month): tinted from header to total row. */
  current?: boolean
  className?: string
}

export interface DataTableProps<R> {
  /** Remembers the chosen sort under this id (`block.table.<id>`). */
  id: string
  /** Accessible name of the table. */
  label: string
  columns: DataColumn<R>[]
  rows: R[]
  rowKey: (row: R) => string
  /** Total rows: always last, whatever the sort, in the Total style. */
  isTotal?: (row: R) => boolean
  /** The current period's row (this year): tinted. */
  isCurrent?: (row: R) => boolean
  /** The order before the first header click; null keeps the given order. */
  defaultSort?: SortState | null
  onRowClick?: (row: R) => void
  /** Phone: the first column stays put while the table scrolls sideways. */
  stickyFirst?: boolean
  className?: string
}

/**
 * The shared table (design-r8 A, Tables): 32px header, 36px rows (44 on phones), numbers
 * right-aligned. Every data header sorts; the active one shows an accent arrow and the choice
 * is remembered per table. Totals stay last; the current period's row or column is tinted.
 */
export function DataTable<R>({
  id,
  label,
  columns,
  rows,
  rowKey,
  isTotal,
  isCurrent,
  defaultSort = null,
  onRowClick,
  stickyFirst,
  className,
}: DataTableProps<R>) {
  const [sort, setSort] = usePersisted<SortState | null>(`block.table.${id}`, defaultSort)
  const byKey = useMemo(() => new Map(columns.map((c) => [c.key, c])), [columns])
  const shown = useMemo(
    () =>
      sortRows(
        rows,
        sort && byKey.has(sort.key) ? sort : null,
        (r, key) => byKey.get(key)!.value(r),
        isTotal,
      ),
    [rows, sort, byKey, isTotal],
  )
  // Only numeric columns align right; the first column and dates read from the left.
  const cls = (c: DataColumn<R>, first = false) =>
    [
      c.kind === 'number' && !first ? 'dt-num' : 'dt-text',
      c.current ? 'dt-cur' : '',
      c.className ?? '',
    ]
      .filter(Boolean)
      .join(' ')
  return (
    <div className={`dt-wrap${stickyFirst ? ' sticky-first' : ''}`}>
      <table className={['dt', className].filter(Boolean).join(' ')} aria-label={label}>
        <thead>
          <tr>
            {columns.map((c, ci) => {
              const active = sort?.key === c.key
              const can = c.sortable !== false
              return (
                <th
                  key={c.key}
                  scope="col"
                  className={cls(c, ci === 0)}
                  aria-sort={
                    active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined
                  }
                >
                  {can ? (
                    <button
                      type="button"
                      className={`dt-sort${active ? ' on' : ''}`}
                      onClick={() => setSort(nextSort(sort, c.key, c.kind))}
                    >
                      <span>{c.label}</span>
                      {active &&
                        (sort!.dir === 'asc' ? (
                          <ArrowUp size={12} aria-hidden />
                        ) : (
                          <ArrowDown size={12} aria-hidden />
                        ))}
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const total = isTotal?.(r) ?? false
            const rc = [total ? 'dt-total' : '', !total && isCurrent?.(r) ? 'dt-cur-row' : '']
            return (
              <tr
                key={rowKey(r)}
                className={rc.filter(Boolean).join(' ') || undefined}
                onClick={onRowClick && !total ? () => onRowClick(r) : undefined}
              >
                {columns.map((c, i) =>
                  i === 0 ? (
                    <th key={c.key} scope="row" className={cls(c, true)}>
                      {c.render ? c.render(r) : c.value(r)}
                    </th>
                  ) : (
                    <td key={c.key} className={cls(c)}>
                      {c.render ? c.render(r) : c.value(r)}
                    </td>
                  ),
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/**
 * A sortable column header for tables that are not a `DataTable` (Budget's grouped lists):
 * the same button and arrow, and the same remembered choice (`useTableSort`).
 */
export function SortHeader({
  label,
  field,
  kind,
  sort,
  onSort,
  className,
}: {
  label: string
  field: string
  kind: ColumnKind
  sort: SortState | null
  onSort: (next: SortState) => void
  className?: string
}) {
  const active = sort?.key === field
  return (
    <th
      scope="col"
      className={[kind === 'number' ? 'dt-num r' : 'dt-text', className].filter(Boolean).join(' ')}
      aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}
    >
      <button
        type="button"
        className={`dt-sort${active ? ' on' : ''}`}
        onClick={() => onSort(nextSort(sort, field, kind))}
      >
        <span>{label}</span>
        {active &&
          (sort!.dir === 'asc' ? (
            <ArrowUp size={12} aria-hidden />
          ) : (
            <ArrowDown size={12} aria-hidden />
          ))}
      </button>
    </th>
  )
}

/** The remembered sort of a table (`block.table.<id>`). */
export const useTableSort = (id: string, initial: SortState | null = null) =>
  usePersisted<SortState | null>(`block.table.${id}`, initial)
