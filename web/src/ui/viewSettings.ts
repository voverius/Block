import { useLiveCached, useTable } from '../lib/sharedLive'
import { useMemo, useState } from 'react'
import { db } from '../data/db'
import { store } from '../data/store'
import { usePersisted } from '../app'
import { relevantDefs } from '../lib/fields'
import { filterFields } from '../lib/listFilter'
import { isClosed } from '../lib/status'
import type { Item, TimeEntry } from '../lib/types'
import { asRaw, type Raw } from '../lib/viewEdit'
import {
  allColumns,
  parseView,
  shownColumns,
  withRollups,
  type Data,
  type ParsedView,
} from '../lib/views'

/** Saved settings of a view without an imported one: ClickUp's default status list. */
export const defaultRaw = (v: ParsedView): Raw => ({
  grouping: { field: v.grouping.field, dir: v.grouping.dir, collapsed: [] },
  settings: { show_subtasks: v.showSubtasks, show_closed_subtasks: v.showClosedSubtasks },
})

/** The device key of a default view's settings (a location without saved views). */
export const localViewKey = (id: string) => `block.vset.${id}`

/**
 * A list view's settings and the data its rows need. Saved views write to the synced views
 * table, so phone and desktop agree; a location without saved views becomes a saved view at its
 * first change (`materialize`), and only where that is impossible keeps settings on this device.
 */
export function useViewSettings(
  view: ParsedView,
  rows: Item[],
  entries: TimeEntry[],
  now: number,
  scopeIds: string[],
  materialize?: (settings: Raw) => Promise<void>,
) {
  const defRows = useTable('field_defs')
  const locations = useTable('field_locations')
  const isDefault = view.id.startsWith('default.')
  const id = view.id
  const viewRows = useTable('views')
  const stored = useMemo(
    () => (isDefault ? undefined : viewRows.find((v) => v.id === id)),
    [viewRows, id, isDefault],
  )
  const [localRaw, setLocalRaw] = usePersisted<Raw | null>(localViewKey(id), null)
  // The settings just saved, until the views table reflects them: quick edits in a row build on
  // each other instead of on the stale stored row.
  const [sent, setSent] = useState<{ raw: Raw; at: number } | null>(null)
  const fresh = sent && (stored?.updated_at ?? 0) < sent.at ? sent.raw : null
  const raw: Raw = isDefault
    ? (localRaw ?? defaultRaw(view))
    : (fresh ?? asRaw(stored?.settings ?? {}))
  const save = (next: Raw) => {
    if (isDefault && materialize) {
      // The derived columns go along, so the saved view shows what this one showed.
      const cols = Array.isArray(next.columns) && next.columns.length
      const full = cols ? next : { ...next, columns: effective.columns }
      setLocalRaw(full)
      // Kept for the saved view this turns into, until its row holds the same.
      setSent({ raw: full, at: store.now() })
      void materialize(full)
    } else if (isDefault) setLocalRaw(next)
    // Not loaded yet: writing now would replace the saved settings with defaults.
    else if (!stored) return
    else {
      setSent({ raw: next, at: store.now() })
      void store.update('views', id, { settings: next })
    }
  }
  const saved = useMemo(
    () =>
      isDefault && localRaw
        ? parseView({ ...view, settings: localRaw })
        : fresh
          ? parseView({ ...view, settings: fresh })
          : view,
    [view, isDefault, localRaw, fresh],
  )
  const separate = saved.showSubtasks === 3

  const tracked = useMemo(() => {
    const m = new Map<string, number>()
    for (const e of entries) {
      if (e.item_id && e.deleted_at === null) {
        m.set(e.item_id, (m.get(e.item_id) ?? 0) + ((e.end_at ?? now) - e.start_at))
      }
    }
    return m
  }, [entries, now])

  const values = useLiveCached(
    `fv:${id}`,
    async () => {
      const ids = rows.map((r) => r.id)
      return ids.length ? db.field_values.where('item_id').anyOf(ids).toArray() : []
    },
    [rows],
    [],
  )
  const liveDefs = useMemo(() => defRows.filter((d) => d.deleted_at === null), [defRows])
  const data: Data = useMemo(() => {
    const vals = new Map<string, unknown>()
    for (const v of values) {
      if (v.deleted_at === null) vals.set(`${v.item_id}|${v.field_def_id}`, v.value)
    }
    const base: Data = { values: vals, defs: new Map(liveDefs.map((d) => [d.id, d])), tracked }
    // Parent rows roll up their subtasks; as separate tasks every row counts on its own.
    return separate ? base : withRollups(base, rows)
  }, [values, liveDefs, tracked, rows, separate])

  // Custom fields of the location: located on it, its lists or ancestors, or used by its tasks.
  const used = useMemo(() => {
    const m = new Map<string, number>()
    for (const v of values) {
      if (v.deleted_at === null && v.value !== null) {
        m.set(v.field_def_id, (m.get(v.field_def_id) ?? 0) + 1)
      }
    }
    return m
  }, [values])
  const scopeKey = scopeIds.join(',')
  const fieldDefs = useMemo(() => {
    const near = new Set([...scopeIds, ...rows.map((r) => r.container_id)])
    return relevantDefs(liveDefs, near, new Set(), new Set(used.keys()), locations)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveDefs, scopeKey, rows, used, locations])

  // A location without saved columns starts with its most used custom fields and the dates.
  const effective = useMemo(() => {
    if (!isDefault || (Array.isArray(localRaw?.columns) && localRaw.columns.length)) return saved
    // Fields that open tasks use: a space full of old closed tasks does not fill the default
    // view with columns that are empty for every row it shows.
    const open = new Set(rows.filter((r) => !isClosed(r.status)).map((r) => r.id))
    const usedOpen = new Map<string, number>()
    for (const v of values) {
      if (v.deleted_at === null && v.value !== null && open.has(v.item_id)) {
        usedOpen.set(v.field_def_id, (usedOpen.get(v.field_def_id) ?? 0) + 1)
      }
    }
    const fits = fieldDefs
      .filter((d) => usedOpen.has(d.id))
      .sort(
        (a, b) =>
          (usedOpen.get(b.id) ?? 0) - (usedOpen.get(a.id) ?? 0) || a.name.localeCompare(b.name),
      )
      .slice(0, 5)
      .sort((a, b) => a.name.localeCompare(b.name))
    const col = (field: string, width: number) => ({ field, hidden: false, width, calc: null })
    return {
      ...saved,
      columns: [
        ...fits.map((d) => col(`cf:${d.id}`, 160)),
        col('startDate', 105),
        col('timeLogged', 120),
        col('dueDate', 105),
      ],
    }
  }, [saved, isDefault, localRaw, fieldDefs, rows, values])

  const columns = useMemo(() => shownColumns(effective, data.defs), [effective, data.defs])
  const chooser = useMemo(
    () => allColumns(effective, data.defs, fieldDefs),
    [effective, data.defs, fieldDefs],
  )
  const fields = useMemo(
    () => filterFields(chooser.flatMap((c) => (c.def ? [c.def] : []))),
    [chooser],
  )
  return { raw, save, saved, effective, data, columns, chooser, fields, isDefault }
}
