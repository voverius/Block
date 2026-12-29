export interface DropDownOption {
  id: string
  name: string
  orderindex: number
  color?: string | null
}
export interface LabelOption {
  id: string
  label: string
  color?: string | null
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

function rawOptions(def: { config: unknown }): Record<string, unknown>[] {
  const cfg = obj(def.config)
  const opts = cfg.options ?? obj(cfg.type_config).options
  return Array.isArray(opts) ? opts.map(obj) : []
}

export function dropDownOptions(def: { config: unknown }): DropDownOption[] {
  // Display order is array order; the orderindex is the option's permanent identity.
  return rawOptions(def).map((o, i) => ({
    id: String(o.id ?? i),
    name: String(o.name ?? o.label ?? ''),
    orderindex: typeof o.orderindex === 'number' ? o.orderindex : i,
    color: typeof o.color === 'string' ? o.color : null,
  }))
}

export function labelOptions(def: { config: unknown }): LabelOption[] {
  return rawOptions(def).map((o) => ({
    id: String(o.id),
    label: String(o.label ?? o.name ?? ''),
    ...(typeof o.color === 'string' ? { color: o.color } : {}),
  }))
}

export function ratingMax(def: { config: unknown }): number {
  const cfg = obj(def.config)
  const inner = obj(cfg.type_config)
  const n = toNumber(cfg.end ?? inner.end ?? cfg.count ?? inner.count)
  return n && n > 0 ? n : 5
}

export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/** A Number field's saved decimal places (0-4), or null when none was set. */
export function numberPrecision(def: { type?: string; config: unknown }): number | null {
  if (def.type !== undefined && def.type !== 'number') return null
  const p = toNumber(obj(def.config).precision)
  return p === null ? null : Math.min(4, Math.max(0, Math.round(p)))
}

/** A number as a Number field shows it: its precision when set, else up to two decimals. */
export function numberText(n: number, def?: { type?: string; config: unknown }): string {
  const p = def ? numberPrecision(def) : null
  return p === null
    ? n.toLocaleString('en-US', { maximumFractionDigits: 2 })
    : n.toLocaleString('en-US', { minimumFractionDigits: p, maximumFractionDigits: p })
}

export function toBool(v: unknown): boolean {
  return v === true || v === 'true' || v === 1
}

/** Glyph of an emoji (rating) field; a star when the config has no code point. */
export function emojiGlyph(def: { config: unknown }): string {
  const cfg = obj(def.config)
  const point = cfg.code_point ?? obj(cfg.type_config).code_point
  const code = typeof point === 'string' ? Number.parseInt(point, 16) : NaN
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff
    ? String.fromCodePoint(code)
    : '\u2605'
}

/**
 * Field definitions worth showing on a task. A def with field locations shows on the lists
 * under any live one (`scope` is the task's container and its ancestors). A removed (soft
 * deleted) location in scope hides it there, and a def that has location rows at all never
 * falls back to its container. Without any row it follows its own container; a global one
 * shows only when this task has a value or another task of its list does.
 */
export function relevantDefs<T extends { id: string; container_id: string | null }>(
  defs: T[],
  scope: Set<string>,
  own: Set<string>,
  usedInList: Set<string>,
  locations: { field_def_id: string; container_id: string; deleted_at: number | null }[] = [],
): T[] {
  const live = new Map<string, string[]>()
  const dead = new Map<string, string[]>()
  for (const l of locations) {
    const m = l.deleted_at === null ? live : dead
    m.set(l.field_def_id, [...(m.get(l.field_def_id) ?? []), l.container_id])
  }
  return defs.filter((d) => {
    const alive = live.get(d.id)
    if (alive?.some((c) => scope.has(c))) return true
    if (dead.get(d.id)?.some((c) => scope.has(c))) return false
    if (own.has(d.id)) return true
    if (alive || dead.has(d.id)) return false
    if (d.container_id === null) return usedInList.has(d.id)
    return scope.has(d.container_id)
  })
}

/**
 * Which location rows change to take a def off one list. `coverAt` are the containers that
 * show it (live locations, or its own container), `path` runs from the space down to the list.
 * A location above the list is split: it is dropped and its other branches get their own.
 */
export function planRemoval(
  coverAt: string[],
  path: string[],
  childrenOf: (id: string) => string[],
): { drop: string[]; add: string[] } {
  const drop: string[] = []
  const add = new Set<string>()
  for (const c of coverAt) {
    const at = path.indexOf(c)
    if (at < 0) continue
    drop.push(c)
    for (let i = at; i < path.length - 1; i++) {
      for (const child of childrenOf(path[i]!)) if (child !== path[i + 1]) add.add(child)
    }
  }
  return { drop, add: [...add] }
}

/** A drop down stores the orderindex of the chosen option, as ClickUp does. */
export function encodeDropDown(def: { config: unknown }, optionId: string): number | null {
  return dropDownOptions(def).find((o) => o.id === optionId)?.orderindex ?? null
}

export function dropDownSelection(def: { config: unknown }, value: unknown): DropDownOption | null {
  const n = toNumber(value)
  return n === null ? null : (dropDownOptions(def).find((o) => o.orderindex === n) ?? null)
}

/** Labels store an array of option ids. */
export function toggleLabel(value: unknown, id: string): string[] {
  const cur = Array.isArray(value) ? value.map(String) : []
  return cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
}

export const FIELD_TYPES: [string, string][] = [
  ['text', 'Text'],
  ['number', 'Number'],
  ['currency', 'Money'],
  ['checkbox', 'Checkbox'],
  ['drop_down', 'Dropdown'],
  ['labels', 'Labels'],
  ['rating', 'Rating'],
  ['date', 'Date'],
  ['url', 'URL'],
  ['email', 'Email'],
  ['phone', 'Phone'],
]

/** Config of a new field definition in the shape the importer stores from ClickUp. */
export function newFieldConfig(
  type: string,
  options: string[],
  newId: () => string,
  count = 5,
): unknown {
  if (type === 'drop_down') {
    return { options: options.map((name, orderindex) => ({ id: newId(), name, orderindex })) }
  }
  if (type === 'labels') return { options: options.map((label) => ({ id: newId(), label })) }
  if (type === 'rating' || type === 'emoji') return { count }
  return null
}

export const optionNames = (def: { type: string; config: unknown }): string[] =>
  def.type === 'labels'
    ? labelOptions(def).map((o) => o.label)
    : dropDownOptions(def).map((o) => o.name)

/** New config after the option names were edited; options keeping their name keep id and colour. */
export function rebuildConfig(
  def: { type: string; config: unknown },
  names: string[],
  newId: () => string,
): unknown {
  if (def.type !== 'drop_down' && def.type !== 'labels') return def.config
  const old = optionRows(def)
  const rows = names.map((name) => {
    const prev = old.find((o) => o.label === name)
    return { id: prev?.id ?? null, label: name, color: prev?.color ?? null }
  })
  return buildOptionsConfig(def, def.type, rows, newId)
}

/** One option as the field form edits it; `id` is null until the option is saved. */
export interface OptionRow {
  id: string | null
  label: string
  color: string | null
}

/** The option rows of a drop down or labels def, in display order. */
export function optionRows(def: { type?: string; config: unknown }): OptionRow[] {
  return def.type === 'labels'
    ? labelOptions(def).map((o) => ({ id: o.id, label: o.label, color: o.color ?? null }))
    : dropDownOptions(def).map((o) => ({ id: o.id, label: o.name, color: o.color ?? null }))
}

/**
 * Config after the option rows were edited, by identity: a row with an id keeps that option's
 * id, orderindex, colour and any other keys; a new drop down option takes the next free
 * orderindex, which is never reused (`next_orderindex`). Array order is the display order.
 */
export function buildOptionsConfig(
  def: { config: unknown } | null,
  type: string,
  rows: OptionRow[],
  newId: () => string,
): unknown {
  const cfg = obj(def?.config)
  const old = def ? rawOptions(def) : []
  const dropDown = type === 'drop_down'
  const indexes = old.map((o, i) => (typeof o.orderindex === 'number' ? o.orderindex : i))
  const stored = toNumber(cfg.next_orderindex) ?? 0
  let next = Math.max(stored, ...indexes.map((n) => n + 1), 0)
  const options = rows.map((r) => {
    const at = old.findIndex((o, i) => String(o.id ?? i) === r.id)
    const prev = at >= 0 ? old[at]! : {}
    const rest = { ...prev }
    delete rest.color
    const base: Record<string, unknown> = { ...rest, id: at >= 0 ? r.id : (r.id ?? newId()) }
    base[dropDown ? 'name' : 'label'] = r.label.trim()
    if (r.color) base.color = r.color
    if (dropDown) base.orderindex = at >= 0 ? indexes[at]! : next++
    return base
  })
  const out: Record<string, unknown> = { ...cfg, options }
  if (dropDown) out.next_orderindex = next
  const ids = new Set(options.map((o) => String(o.id)))
  if (typeof out.default_option_id === 'string' && !ids.has(out.default_option_id)) {
    delete out.default_option_id
  }
  if (Array.isArray(out.default_option_ids)) {
    const keep = out.default_option_ids.filter((x) => ids.has(String(x)))
    if (keep.length) out.default_option_ids = keep
    else delete out.default_option_ids
  }
  return out
}

/** Per field def: how many tasks hold a value and in which containers they sit. */
export function fieldUsage(
  values: { item_id: string; field_def_id: string; value: unknown; deleted_at: number | null }[],
  itemContainer: Map<string, string>,
): Map<string, { count: number; containers: Set<string> }> {
  const out = new Map<string, { count: number; containers: Set<string> }>()
  for (const v of values) {
    const c = itemContainer.get(v.item_id)
    if (v.deleted_at !== null || c === undefined) continue
    if (v.value === null || v.value === undefined || v.value === '') continue
    const u = out.get(v.field_def_id) ?? { count: 0, containers: new Set<string>() }
    u.count++
    u.containers.add(c)
    out.set(v.field_def_id, u)
  }
  return out
}

/** Per row: null when fine, 'empty' for a blank label, 'duplicate' for a repeated one. */
export function validateRows(rows: OptionRow[]): (null | 'empty' | 'duplicate')[] {
  const seen = new Set<string>()
  return rows.map((r) => {
    const k = r.label.trim().toLowerCase()
    if (!k) return 'empty'
    if (seen.has(k)) return 'duplicate'
    seen.add(k)
    return null
  })
}

export type OptionSort = 'manual' | 'az' | 'za'

export function sortRows(rows: OptionRow[], by: OptionSort): OptionRow[] {
  if (by === 'manual') return rows
  const sign = by === 'az' ? 1 : -1
  return [...rows].sort(
    (a, b) => sign * a.label.localeCompare(b.label, undefined, { numeric: true }),
  )
}

/**
 * What a new task gets for this field, or undefined. Only `default_option_id` (drop down) and
 * `default_option_ids` (labels) count: imported ClickUp drop downs carry a meaningless
 * `default: 0`.
 */
export function defaultValueOf(def: { type: string; config: unknown }): unknown {
  const cfg = obj(def.config)
  if (def.type === 'drop_down') {
    const id = cfg.default_option_id
    return typeof id === 'string' ? (encodeDropDown(def, id) ?? undefined) : undefined
  }
  if (def.type === 'labels') {
    const ids = Array.isArray(cfg.default_option_ids) ? cfg.default_option_ids.map(String) : []
    const live = ids.filter((id) => labelOptions(def).some((o) => o.id === id))
    return live.length ? live : undefined
  }
  return undefined
}

const usesOption = (def: { type: string; config: unknown }, value: unknown, id: string) =>
  def.type === 'labels'
    ? Array.isArray(value) && value.map(String).includes(id)
    : dropDownSelection(def, value)?.id === id

/** How many of these stored values use the option. */
export function optionUsage(
  def: { type: string; config: unknown },
  values: unknown[],
  optionId: string,
): number {
  return values.filter((v) => usesOption(def, v, optionId)).length
}

/** A stored value once options were deleted: their picks vanish, null when nothing is left. */
export function valueAfterRemoval(
  def: { type: string; config: unknown },
  value: unknown,
  removed: string[],
): unknown {
  if (def.type === 'labels') {
    if (!Array.isArray(value)) return value
    const kept = value.filter((x) => !removed.includes(String(x)))
    if (kept.length === value.length) return value
    return kept.length ? kept : null
  }
  const sel = def.type === 'drop_down' ? dropDownSelection(def, value) : null
  return sel && removed.includes(sel.id) ? null : value
}

export type FormulaFormat = 'number' | 'currency' | 'duration' | 'percent'
export const FORMULA_FORMATS: [FormulaFormat, string][] = [
  ['number', 'Number'],
  ['currency', 'Currency'],
  ['duration', 'Duration'],
  ['percent', 'Percent'],
]

/** Money-like names: ClickUp formulas carry no unit, so these read as euros until changed. */
const MONEY = /\b(price|cost|costs|amount|fee|fees|revenue|total)\b/i

/** How a formula field's values read: the chosen format, else currency for money names. */
export function formulaFormat(def: { name: string; config: unknown }): FormulaFormat {
  const f = obj(def.config).format
  if (f === 'number' || f === 'currency' || f === 'duration' || f === 'percent') return f
  return MONEY.test(def.name) ? 'currency' : 'number'
}
