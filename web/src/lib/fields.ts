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
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\u2605'
}

/**
 * Field definitions worth showing on a task. Defs scoped to a container show inside its
 * scope; global ones only when this task has a value or another task of its list does.
 */
export function relevantDefs<T extends { id: string; container_id: string | null }>(
  defs: T[], scope: Set<string>, own: Set<string>, usedInList: Set<string>,
): T[] {
  return defs.filter((d) => (d.container_id === null
    ? own.has(d.id) || usedInList.has(d.id) : scope.has(d.container_id)) || own.has(d.id))
}
