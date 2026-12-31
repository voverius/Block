/**
 * The diets the owner keeps and what one comes to on a day. A diet stores the rule (value and
 * unit); grams are worked out per date, so a later weigh-in never changes an earlier day.
 */
import type { WeighIn } from './progress'

export type Unit = 'g' | 'g_kg'
export interface Amount {
  value: number
  unit: Unit
}
/** A typed figure, whatever the others leave of the calories, or open. */
export type Macro = Amount | 'rest' | null
export const MACROS = ['protein', 'carbs', 'fat', 'fibre'] as const
export type MacroName = (typeof MACROS)[number]

export interface Diet extends Record<MacroName, Macro> {
  id: string
  name: string
  colour: string
  kcal: number
}

/** What a stretch of days keeps of its diet; its calories stand beside it. */
export type DietRule = Omit<Diet, 'id' | 'kcal'>

/** At or under this many grams of carbs a day is a low-carb one. */
export const LOW_CARBS = 50

export interface Grams extends Record<MacroName, number | null> {
  kcal: number
}

export const KCAL_PER_GRAM = { protein: 4, carbs: 4, fat: 9, fibre: 2 }
export const LIMITS = {
  kcal: { min: 1000, max: 5000 },
  g: { min: 0, max: 1000 },
  g_kg: { min: 0, max: 5 },
  name: 30,
}
export const DIET_COLOURS = ['#5b8def', '#e8875a', '#c9a227', '#4cc3a0', '#e0a6cb', '#b4bac3']

export const within = (v: unknown, { min, max }: { min: number; max: number }): v is number =>
  typeof v === 'number' && v >= min && v <= max

/** The last weigh-in at or before the day; null before the first one. */
export const weightAt = (scale: WeighIn[], date: string): number | null =>
  scale.reduce<WeighIn | null>(
    (best, w) => (w.date <= date && (!best || w.date >= best.date) ? w : best),
    null,
  )?.kg ?? null

function typed(macro: Macro, kg: number | null): number | null {
  if (!macro || macro === 'rest') return null
  if (macro.unit === 'g') return macro.value
  return kg === null ? null : Math.round(macro.value * kg)
}

const energy = (grams: Grams, names: readonly MacroName[] = MACROS) =>
  names.reduce((sum, k) => sum + (grams[k] ?? 0) * KCAL_PER_GRAM[k], 0)

/** Protein, carbs and fat besides the one that takes the rest. */
const others = (rest: MacroName) => MACROS.filter((k) => k !== rest && k !== 'fibre')

export function gramsOn(diet: Omit<Diet, 'id'>, scale: WeighIn[], date: string): Grams {
  const kg = weightAt(scale, date)
  const out: Grams = {
    kcal: diet.kcal,
    protein: typed(diet.protein, kg),
    carbs: typed(diet.carbs, kg),
    fat: typed(diet.fat, kg),
    fibre: typed(diet.fibre, kg),
  }
  const rest = MACROS.find((k) => diet[k] === 'rest')
  if (rest && others(rest).every((k) => out[k] !== null)) {
    out[rest] = Math.max(0, Math.round((diet.kcal - energy(out)) / KCAL_PER_GRAM[rest]))
  }
  return out
}

/**
 * The diet at other calories: protein and fibre stay, carbs and fat share the rest. Where one of
 * them takes the rest, or a figure is open, only the calories change.
 */
export function atCalories(diet: Diet, kcal: number, scale: WeighIn[], date: string): Diet {
  const { min, max } = LIMITS.kcal
  const out: Diet = { ...diet, kcal: Math.min(max, Math.max(min, Math.round(kcal))) }
  const grams = gramsOn(out, scale, date)
  if (diet.carbs === 'rest' || diet.fat === 'rest') return out
  if (grams.protein === null || grams.carbs === null || grams.fat === null) return out
  const shared = energy(grams, ['carbs', 'fat'])
  if (!shared) return out
  const share = Math.max(0, out.kcal - energy(grams, ['protein', 'fibre'])) / shared
  const scaled = (m: Macro): Macro => {
    if (!m || m === 'rest') return m
    const value = m.value * share
    const round = m.unit === 'g' ? Math.round(value) : Math.round(value * 100) / 100
    return { unit: m.unit, value: Math.min(LIMITS[m.unit].max, round) }
  }
  return { ...out, carbs: scaled(diet.carbs), fat: scaled(diet.fat) }
}

/** What does not add up, as one line; null when it does. */
export function addUp(diet: Omit<Diet, 'id'>, scale: WeighIn[], date: string): string | null {
  if (weightAt(scale, date) === null) {
    const perKg = MACROS.some((k) => {
      const m = diet[k]
      return !!m && m !== 'rest' && m.unit === 'g_kg'
    })
    if (perKg) return 'No weigh-in yet, so g/kg has no grams'
  }
  const grams = gramsOn(diet, scale, date)
  const rest = MACROS.find((k) => diet[k] === 'rest')
  if (rest) {
    const open = others(rest).find((k) => grams[k] === null)
    if (open) return `No rest for ${rest} while ${open} is open`
  }
  const over = Math.round(energy(grams) - diet.kcal)
  // Rounded grams and the usual 4, 4 and 9 never land exactly.
  const slack = Math.max(50, diet.kcal * 0.06)
  if (over > slack) return `${over} kcal more than the day`
  const all = (['protein', 'carbs', 'fat'] as const).every((k) => grams[k] !== null)
  return all && -over > slack ? `${-over} kcal not assigned` : null
}

const g = (value: number): Amount => ({ value, unit: 'g' })
const perKg = (value: number): Amount => ({ value, unit: 'g_kg' })

/** What a new person starts with; nothing here is anybody's own figure. */
export function startingDiets(): Diet[] {
  const diet = (id: string, name: string, colour: number, kcal: number) => ({
    id,
    name,
    colour: DIET_COLOURS[colour]!,
    kcal,
  })
  return [
    {
      ...diet('high_protein', 'High protein', 0, 2000),
      protein: perKg(2),
      carbs: 'rest',
      fat: perKg(0.8),
      fibre: g(30),
    },
    {
      ...diet('keto', 'Keto', 1, 2000),
      protein: perKg(1.6),
      carbs: g(25),
      fat: 'rest',
      fibre: g(25),
    },
    {
      ...diet('free', 'Free days', 2, 2500),
      protein: perKg(1.6),
      carbs: null,
      fat: null,
      fibre: g(30),
    },
  ]
}

function normalizeMacro(raw: unknown, restAllowed: boolean): Macro {
  if (raw === 'rest') return restAllowed ? 'rest' : null
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const unit = r.unit === 'g' || r.unit === 'g_kg' ? r.unit : null
  return unit && within(r.value, LIMITS[unit]) ? { value: r.value, unit } : null
}

/** A diet as it can be trusted; null without an id. At most one figure takes the rest. */
export function normalizeDiet(raw: unknown): Diet | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if (typeof r.id !== 'string' || !r.id) return null
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, LIMITS.name) : ''
  const colour = typeof r.colour === 'string' && /^#[0-9a-f]{6}$/i.test(r.colour) ? r.colour : null
  // Carbs have the first claim on the rest.
  const rest = (['carbs', 'fat', 'protein'] as const).find((k) => r[k] === 'rest')
  return {
    id: r.id,
    name: name || 'Diet',
    colour: colour ?? DIET_COLOURS[0]!,
    kcal: within(r.kcal, LIMITS.kcal) ? Math.round(r.kcal) : 2000,
    protein: normalizeMacro(r.protein, rest === 'protein'),
    carbs: normalizeMacro(r.carbs, rest === 'carbs'),
    fat: normalizeMacro(r.fat, rest === 'fat'),
    fibre: normalizeMacro(r.fibre, false),
  }
}

export function normalizeDiets(raw: unknown): Diet[] {
  const list = (Array.isArray(raw) ? raw : []).map(normalizeDiet).filter((d) => d !== null)
  return list.filter((d, i) => list.findIndex((o) => o.id === d.id) === i)
}

/** The stored list, else the starting diets. */
export function dietsFrom(diets: unknown): Diet[] {
  const list = normalizeDiets(diets)
  return list.length ? list : startingDiets()
}
