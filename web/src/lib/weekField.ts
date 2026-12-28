import { dropDownOptions, toNumber } from './fields'
import { getZone, wall } from './zone'

/**
 * The Week field's auto-fill (owner point 10): the ISO week of the task's start date, else its
 * due date, in Block's zone. It is a setting of one numeric drop down named "Week"
 * (`config.autofill = { kind: 'iso_week', manual: [item ids] }`); a value picked by hand is an
 * override listed in `manual` until "Use automatic week" removes it.
 *
 * Recurrence: when a successor task is created, call `autoWeekValue(def, newTask)` (or let the
 * store listener in data/fieldAuto.ts do it) so its Week follows its own dates.
 */

export const WEEK_AUTOFILL = 'iso_week'

interface Def {
  name?: string
  type?: string
  config: unknown
}
interface Dated {
  id: string
  start_at: number | null
  due_at: number | null
}
interface AutoFill {
  kind: string
  manual: string[]
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

/** ISO 8601 week (Monday first; week 1 holds the year's first Thursday) of a moment in `tz`. */
export function isoWeek(ms: number, tz: string = getZone()): { year: number; week: number } {
  const w = wall(ms, tz)
  const day = new Date(Date.UTC(w.y, w.m, w.d))
  const dow = (day.getUTCDay() + 6) % 7 // Monday 0
  day.setUTCDate(day.getUTCDate() - dow + 3) // the Thursday of this week
  const year = day.getUTCFullYear()
  const jan4 = new Date(Date.UTC(year, 0, 4))
  const firstThursday = Date.UTC(year, 0, 4 - ((jan4.getUTCDay() + 6) % 7) + 3)
  return { year, week: 1 + Math.round((day.getTime() - firstThursday) / (7 * 86_400_000)) }
}

/** The date a task's week follows: its start, else its due date. */
export const weekDateOf = (t: { start_at: number | null; due_at: number | null }) =>
  t.start_at ?? t.due_at

/** A drop down named Week whose options are all whole numbers: the one field auto-fill fits. */
export function canAutoWeek(def: Def): boolean {
  if (def.type !== 'drop_down' || def.name?.trim().toLowerCase() !== 'week') return false
  const opts = dropDownOptions(def)
  return opts.length > 0 && opts.every((o) => /^\d{1,2}$/.test(o.name.trim()))
}

function autofill(def: Def): AutoFill | null {
  const a = obj(obj(def.config).autofill)
  if (a.kind !== WEEK_AUTOFILL) return null
  return { kind: WEEK_AUTOFILL, manual: Array.isArray(a.manual) ? a.manual.map(String) : [] }
}

export const isWeekAuto = (def: Def) => autofill(def) !== null

export const isWeekOverride = (def: Def, itemId: string) =>
  autofill(def)?.manual.includes(itemId) ?? false

/** Config with `itemId` marked as a manual value (`on`) or back on automatic. */
export function withWeekOverride(def: Def, itemId: string, on: boolean): unknown {
  const cfg = obj(def.config)
  const a = autofill(def) ?? { kind: WEEK_AUTOFILL, manual: [] }
  const manual = a.manual.filter((id) => id !== itemId)
  if (on) manual.push(itemId)
  return { ...cfg, autofill: { kind: WEEK_AUTOFILL, manual } }
}

/** Config with auto-fill off; the values stay as they are. */
export function withoutWeekAuto(def: Def): unknown {
  const cfg = { ...obj(def.config) }
  delete cfg.autofill
  return cfg
}

/**
 * The value automation gives a task: the orderindex of the option labelled with its ISO week;
 * null without dates; undefined when that week has no option (see `ensureWeekOptions`).
 */
export function autoWeekValue(
  def: Def,
  t: { start_at: number | null; due_at: number | null },
  tz: string = getZone(),
): number | null | undefined {
  const ms = weekDateOf(t)
  if (ms === null) return null
  const { week } = isoWeek(ms, tz)
  return dropDownOptions(def).find((o) => Number(o.name.trim()) === week)?.orderindex
}

const same = (a: unknown, b: unknown) => {
  const x = toNumber(a)
  const y = toNumber(b)
  return x === y
}

/**
 * Turning auto-fill on: an existing value that differs from the computed week stays as a manual
 * override; one that matches (or an empty one) becomes automatic.
 */
export function weekAutoConfig(
  def: Def,
  items: Dated[],
  values: Map<string, unknown>,
  tz: string = getZone(),
): unknown {
  const manual = items
    .filter((t) => {
      const v = values.get(t.id)
      if (toNumber(v) === null) return false
      return !same(v, autoWeekValue(def, t, tz))
    })
    .map((t) => t.id)
  return { ...obj(def.config), autofill: { kind: WEEK_AUTOFILL, manual } }
}

/** The automatic values to write: tasks not overridden whose value differs from their week. */
export function weekWrites(
  def: Def,
  items: Dated[],
  values: Map<string, unknown>,
  tz: string = getZone(),
): { item_id: string; value: number | null }[] {
  const a = autofill(def)
  if (!a) return []
  const out: { item_id: string; value: number | null }[] = []
  for (const t of items) {
    if (a.manual.includes(t.id)) continue
    const next = autoWeekValue(def, t, tz)
    if (next === undefined) continue
    if (!same(values.get(t.id), next)) out.push({ item_id: t.id, value: next })
  }
  return out
}

/**
 * Config with options "1"–"53" all present: missing ones are appended after the existing ones
 * with fresh orderindexes (never reusing one), so stored values keep their meaning. Null when
 * nothing is missing.
 */
export function ensureWeekOptions(def: Def, newId: () => string): unknown {
  const cfg = obj(def.config)
  const raw = Array.isArray(cfg.options) ? (cfg.options as unknown[]) : []
  const have = new Set(dropDownOptions(def).map((o) => Number(o.name.trim())))
  const missing = Array.from({ length: 53 }, (_, i) => i + 1).filter((n) => !have.has(n))
  if (!missing.length) return null
  const used = dropDownOptions(def).map((o) => o.orderindex + 1)
  let next = Math.max(toNumber(cfg.next_orderindex) ?? 0, ...used, 0)
  const added = missing.map((n) => ({
    id: newId(),
    name: String(n),
    color: null,
    orderindex: next++,
  }))
  return { ...cfg, options: [...raw, ...added], next_orderindex: next }
}
