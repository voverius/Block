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
  return rawOptions(def)
    .map((o, i) => ({
      id: String(o.id ?? i),
      name: String(o.name ?? o.label ?? ''),
      orderindex: typeof o.orderindex === 'number' ? o.orderindex : i,
      color: typeof o.color === 'string' ? o.color : null,
    }))
    .sort((a, b) => a.orderindex - b.orderindex)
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
 * under any of them (`scope` is the task's container and its ancestors). Without locations it
 * follows its own container; a global one shows only when this task has a value or another
 * task of its list does.
 */
export function relevantDefs<T extends { id: string; container_id: string | null }>(
  defs: T[],
  scope: Set<string>,
  own: Set<string>,
  usedInList: Set<string>,
  locations: { field_def_id: string; container_id: string; deleted_at: number | null }[] = [],
): T[] {
  const located = new Map<string, string[]>()
  for (const l of locations) {
    if (l.deleted_at !== null) continue
    located.set(l.field_def_id, [...(located.get(l.field_def_id) ?? []), l.container_id])
  }
  return defs.filter((d) => {
    if (own.has(d.id)) return true
    const where = located.get(d.id)
    if (where) return where.some((c) => scope.has(c))
    if (d.container_id === null) return usedInList.has(d.id)
    return scope.has(d.container_id)
  })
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
  const old = rawOptions(def)
  const key = def.type === 'labels' ? 'label' : 'name'
  const options = names.map((name, orderindex) => {
    const prev = old.find((o) => String(o[key] ?? o.name ?? o.label ?? '') === name)
    const base = {
      id: String(prev?.id ?? newId()),
      [key]: name,
      ...(typeof prev?.color === 'string' ? { color: prev.color } : {}),
    }
    return def.type === 'labels' ? base : { ...base, orderindex }
  })
  return { ...obj(def.config), options }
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
