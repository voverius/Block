import type { Holidays } from './settings'

/**
 * Bundled public holidays of Málaga (municipality, Andalucía, Spain), a versioned data set.
 * Holidays never move tasks; they only mark the day.
 */
export const HOLIDAY_DATA = {
  version: '2026-27.1',
  jurisdiction: 'Málaga municipality, Andalucía, Spain',
  zone: 'Europe/Madrid',
  years: [2026, 2027],
  /** Publication of the regional and the local days (BOJA / BOE). */
  published: {
    2026: { regional: '2025-05-19', local: '2025-10-14' },
    2027: { regional: '2026-10-13', local: '2026-10-29' },
  } as Record<number, { regional: string; local: string }>,
  /** Cross-checked against secondary sources citing the gazettes, not the gazette text. */
  verified: '2026-12-27',
  sources: [
    'https://www.juntadeandalucia.es/boja/2025/93/1',
    'https://www.juntadeandalucia.es/boja/2026/84/1',
    'https://www.juntadeandalucia.es/boja/2025/197/28',
    'https://www.juntadeandalucia.es/boja/2026/210/25',
    'https://www.malaga.eu/la-ciudad/dias-festivos/',
  ],
} as const

/** `date` is the day it is observed; `from` is the fixed day it moved from (traslado). */
interface Entry {
  date: string
  name: string
  from?: string
}

const ENTRIES: Entry[] = [
  { date: '2026-01-01', name: 'Año Nuevo' },
  { date: '2026-01-06', name: 'Reyes' },
  { date: '2026-02-28', name: 'Día de Andalucía' },
  { date: '2026-04-02', name: 'Jueves Santo' },
  { date: '2026-04-03', name: 'Viernes Santo' },
  { date: '2026-05-01', name: 'Fiesta del Trabajo' },
  { date: '2026-08-15', name: 'Asunción de la Virgen' },
  { date: '2026-08-19', name: 'Incorporación de Málaga a Castilla' },
  { date: '2026-09-08', name: 'Virgen de la Victoria' },
  { date: '2026-10-12', name: 'Fiesta Nacional de España' },
  { date: '2026-11-02', name: 'Todos los Santos', from: '2026-11-01' },
  { date: '2026-12-07', name: 'Día de la Constitución', from: '2026-12-06' },
  { date: '2026-12-08', name: 'Inmaculada Concepción' },
  { date: '2026-12-25', name: 'Navidad' },
  { date: '2027-01-01', name: 'Año Nuevo' },
  { date: '2027-01-06', name: 'Reyes' },
  { date: '2027-03-01', name: 'Día de Andalucía', from: '2027-02-28' },
  { date: '2027-03-25', name: 'Jueves Santo' },
  { date: '2027-03-26', name: 'Viernes Santo' },
  { date: '2027-05-01', name: 'Fiesta del Trabajo' },
  { date: '2027-08-16', name: 'Asunción de la Virgen', from: '2027-08-15' },
  { date: '2027-08-19', name: 'Incorporación de Málaga a Castilla' },
  { date: '2027-09-08', name: 'Virgen de la Victoria' },
  { date: '2027-10-12', name: 'Fiesta Nacional de España' },
  { date: '2027-11-01', name: 'Todos los Santos' },
  { date: '2027-12-06', name: 'Día de la Constitución' },
  { date: '2027-12-08', name: 'Inmaculada Concepción' },
  { date: '2027-12-25', name: 'Navidad' },
]

export interface Holiday {
  /** `YYYY-MM-DD` in Europe/Madrid. */
  date: string
  /** The name, with "(traslado)" when the holiday moved to a Monday. */
  label: string
  jurisdiction: string
  source: string
  moved: boolean
}

/** The two local days; every other holiday is regional or national. */
const LOCAL = new Set<string>(['08-19', '09-08'])

const BY_DATE = new Map<string, Holiday>(
  ENTRIES.map((e) => [
    e.date,
    {
      date: e.date,
      label: e.from ? `${e.name} (traslado)` : e.name,
      jurisdiction: HOLIDAY_DATA.jurisdiction,
      source:
        HOLIDAY_DATA.sources[(LOCAL.has(e.date.slice(5)) ? 2 : 0) + (e.date < '2027' ? 0 : 1)] ??
        HOLIDAY_DATA.sources[4],
      moved: Boolean(e.from),
    },
  ]),
)

/** The holiday on a local day `YYYY-MM-DD`, if any, for someone who chose these `holidays`. */
export const holidayOn = (date: string, holidays: Holidays): Holiday | undefined =>
  holidays === 'malaga' ? BY_DATE.get(date) : undefined

/** The holidays from `from` up to but not including `to` (both `YYYY-MM-DD`), in order. */
export const holidaysBetween = (from: string, to: string): Holiday[] =>
  ENTRIES.filter((e) => e.date >= from && e.date < to).map((e) => BY_DATE.get(e.date)!)

/** The year of a day outside the verified data, else null. */
export const unverifiedYear = (date: string): number | null => {
  const year = Number(date.slice(0, 4))
  return (HOLIDAY_DATA.years as readonly number[]).includes(year) ? null : year
}

/** Note for a range that includes an uncovered year. */
export const holidayNote = (from: string, to: string, holidays: Holidays): string | null => {
  if (holidays === 'none') return null
  const last = unverifiedYear(to) !== null ? to : from
  const year = unverifiedYear(from) ?? unverifiedYear(last)
  return year === null ? null : `Holiday dates not yet verified for ${year}`
}
