/** Wording and small decisions behind the Routines UI (round 7); pure, no storage. */
import { SHORT_MONTHS } from './dayFormat'
import { DEFAULT_COPY, DEFAULT_RULE, type RecurrenceRule } from './recurrence'
import { addDays, weekdayIndex, type DayState, type TargetVersion, type Ymd } from './routines'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export type CheckInAction =
  | { kind: 'done'; label: 'Done today' }
  | { kind: 'record'; label: 'Record check-in' }
  | { kind: 'checked'; label: 'Done today' }
  | { kind: 'none'; label: '' }

/** The one check-in button of a row: finish today's real task, or only record history. */
export function checkInAction(r: {
  archived: boolean
  today: { state: DayState; hasRealOccurrence: boolean; canDone: boolean }
}): CheckInAction {
  if (r.archived) return { kind: 'none', label: '' }
  if (r.today.state === 'done') return { kind: 'checked', label: 'Done today' }
  if (!r.today.canDone) return { kind: 'none', label: '' }
  return r.today.hasRealOccurrence
    ? { kind: 'done', label: 'Done today' }
    : { kind: 'record', label: 'Record check-in' }
}

const WORD: Record<DayState, string> = {
  done: 'done',
  skipped: 'skipped',
  cancelled: 'cancelled',
  missed: 'missed',
  pending: 'pending',
  off: 'not expected',
}
/** Colour is never the only signal: every state has a word. */
export const dayWord = (s: DayState): string => WORD[s]

export const dotsSummary = (days: { date: Ymd; state: DayState }[]): string =>
  days.map((d) => `${DAYS[weekdayIndex(d.date)]} ${dayWord(d.state)}`).join(', ')

/** `Mon, Wed, Fri` for a Monday-first mask. */
export const weekdayNames = (mask: number): string =>
  DAYS.filter((_, i) => mask & (1 << i)).join(', ')

export function targetText(t: TargetVersion): string {
  if (t.mode === 'weekly') {
    const n = t.per_week ?? 0
    return `${n} day${n === 1 ? '' : 's'} per week`
  }
  return `Scheduled days: ${t.weekdays === 127 ? 'every day' : weekdayNames(t.weekdays)}`
}

/** `28 Dec` for a day. */
export const shortDay = (d: Ymd): string =>
  `${Number(d.slice(8))} ${SHORT_MONTHS[Number(d.slice(5, 7)) - 1]}`

export const effectText = (monday: Ymd): string => `Takes effect next Monday ${shortDay(monday)}`

/** A repeat for a task made with its routine: weekly on the chosen days (Sunday-first), or daily. */
export function repeatRule(weekdays: number[], timeMin: number | null = null): RecurrenceRule {
  const all = new Set(weekdays).size === 7
  return {
    ...DEFAULT_RULE,
    unit: all ? 'day' : 'week',
    weekdays: all ? [] : [...new Set(weekdays)].sort((a, b) => a - b),
    timeMin,
    copy: { ...DEFAULT_COPY },
  }
}

/** The first day from `from` (included) that falls on one of the Sunday-first `weekdays`. */
export function firstRuleDay(weekdays: number[], from: Ymd): Ymd {
  for (let i = 0; i < 7; i++) {
    const d = addDays(from, i)
    if (weekdays.includes((weekdayIndex(d) + 1) % 7)) return d
  }
  return from
}

/** What the routine row of a task detail says. */
export function taskRoutineLabel(r: { archived: boolean; weekLabel: string }): string {
  if (r.archived) return 'Archived routine'
  return `Routine · ${r.weekLabel || 'Paused'}`
}
