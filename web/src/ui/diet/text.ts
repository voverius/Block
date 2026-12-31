/** The Diet page's words, and what the diet sheet's fields hold while they are typed. */
import { wayOf, type Goal, type Holding } from '../../lib/goal'
import { clock, daysBetween, fmt } from '../../lib/food'
import { LIMITS, within, type Diet, type Grams, type Macro, type Unit } from '../../lib/targets'
import { dayMonth } from '../progressText'

/** "31 May", with the year only when it is another one. */
export const day = (date: string, today: string) =>
  date.slice(0, 4) === today.slice(0, 4) ? dayMonth(date) : `${dayMonth(date)} ${date.slice(0, 4)}`

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const weekday = (date: string) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]!

export const span = (from: number, to: number) => `${clock(from)} to ${clock(to)}`

export const macroLine = (g: Omit<Grams, 'kcal'>) =>
  (['protein', 'carbs', 'fat', 'fibre'] as const)
    .filter((k) => g[k] !== null)
    .map((k) => `${k[0]!.toUpperCase()}${k.slice(1)} ${fmt(g[k]!)}`)
    .join(' · ')

/** A typed number, comma or point; null when it is none. */
export const numberIn = (text: string): number | null => {
  const t = text.trim().replace(',', '.')
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null
}

/** What the typed figure comes to in the other unit at this weight; empty when unknown. */
export function otherUnit(text: string, unit: Unit, kg: number | null): string {
  const n = numberIn(text)
  if (n === null || !kg) return ''
  return String(unit === 'g' ? Math.round((n / kg) * 10) / 10 : Math.round(n * kg))
}

export interface MacroDraft {
  text: string
  unit: Unit
}
export interface DietDraft {
  id: string
  name: string
  colour: string
  kcal: string
  protein: MacroDraft
  carbs: MacroDraft
  fat: MacroDraft
  fibre: MacroDraft
  /** Empty carbs take the rest unless this is set. */
  carbsOpen: boolean
  /** Fat left empty takes the rest, where carbs do not. */
  fatRest: boolean
}

const draftOf = (m: Macro): MacroDraft =>
  m && m !== 'rest' ? { text: String(m.value), unit: m.unit } : { text: '', unit: 'g' }

export const draftOfDiet = (d: Diet): DietDraft => ({
  id: d.id,
  name: d.name,
  colour: d.colour,
  kcal: String(d.kcal),
  protein: draftOf(d.protein),
  carbs: draftOf(d.carbs),
  fat: draftOf(d.fat),
  fibre: draftOf(d.fibre),
  carbsOpen: d.carbs === null,
  fatRest: d.fat === 'rest',
})

export const kcalError = (text: string) => {
  const n = numberIn(text)
  return n !== null && within(n, LIMITS.kcal)
    ? null
    : `${fmt(LIMITS.kcal.min)} to ${fmt(LIMITS.kcal.max)}`
}

export const macroError = ({ text, unit }: MacroDraft) => {
  const n = numberIn(text)
  if (!text.trim() || (n !== null && within(n, LIMITS[unit]))) return null
  return `0 to ${fmt(LIMITS[unit].max)}`
}

/** The diet the fields describe; null while one of them does not fit. */
export function dietOfDraft(d: DietDraft): Diet | null {
  const name = d.name.trim().slice(0, LIMITS.name)
  const macros = [d.protein, d.carbs, d.fat, d.fibre]
  if (!name || kcalError(d.kcal) || macros.some(macroError)) return null
  const macro = ({ text, unit }: MacroDraft): Macro =>
    text.trim() ? { value: numberIn(text)!, unit } : null
  const carbs = macro(d.carbs) ?? (d.carbsOpen ? null : 'rest')
  return {
    id: d.id,
    name,
    colour: d.colour,
    kcal: Math.round(numberIn(d.kcal)!),
    protein: macro(d.protein),
    carbs,
    fat: macro(d.fat) ?? (d.fatRest && carbs !== 'rest' ? 'rest' : null),
    fibre: macro(d.fibre),
  }
}

/** How far past the wished day the reach day is; null when it is not. */
export function lateBy(by: string | null, reached: string | null): string | null {
  if (!by || !reached || reached <= by) return null
  const weeks = Math.max(1, Math.round(daysBetween(by, reached) / 7))
  return `${weeks} week${weeks === 1 ? '' : 's'} late`
}

/** When the chosen calories get there, or that they do not. */
export function resultLine(at: {
  today: string
  kcal: number
  /** The goal weight. */
  kg: number
  by: string | null
  reached: string | null
}): string {
  const { today, kcal, kg, reached } = at
  if (!reached) return `${fmt(kcal)} kcal will not reach ${kg} kg`
  return `At ${fmt(kcal)} kcal by ${day(reached, today)}`
}

/** The goal once its weight is reached: hold it, from here. */
export const maintaining = (goal: Goal, nowKg: number | null): Goal => {
  const from = wayOf(goal)
  return {
    mode: 'maintain',
    kg: goal.kg,
    by: goal.by,
    band: goal.band,
    start: goal.start ?? nowKg,
    ...(from && { from }),
  }
}

/** The way on from a reached goal, naming what will be eaten where that is known. */
export const startMaintaining = (burns: number | null) =>
  burns === null ? 'Start maintaining' : `Start maintaining at ${fmt(burns)}`

/** Maintaining, in two words: inside the band, or how far past it. */
export const holdingLine = (h: Holding) =>
  h.state === 'holding' ? 'Holding' : `${h.off} kg ${h.state}`
