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
  const end = cfg.end ?? obj(cfg.type_config).end
  const n = toNumber(end)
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
