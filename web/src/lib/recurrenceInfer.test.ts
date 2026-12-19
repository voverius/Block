import { describe, expect, it } from 'vitest'
import {
  editedRule,
  seriesKey,
  suggestSeries,
  suggestionText,
  weekdaysLabel,
} from './recurrenceInfer'
import {
  applyGhostDurations,
  occupiedSlots,
  slotKey,
  futureOccurrences,
  DEFAULT_RULE,
  type RecurrenceRule,
} from './recurrence'
import type { Item } from './types'

const at = (m: number, d: number, h = 7, min = 0) => new Date(2026, m - 1, d, h, min).getTime()
// Saturday 19 December 2026 noon.
const NOW = at(12, 19, 12)
let n = 0
const task = (name: string, start: number, mins = 15, list = 'L'): Item =>
  ({
    id: `i${++n}`,
    container_id: list,
    name,
    start_at: start,
    due_at: start + mins * 60_000,
    deleted_at: null,
    archived: false,
    parent_item_id: null,
  }) as unknown as Item

/** One task per day from `from` to `to` (Mondays first) on the given weekdays. */
function days(name: string, from: Date, to: Date, weekdays: number[], h = 7, mins = 15) {
  const out: Item[] = []
  for (const d = new Date(from); d <= to; d.setDate(d.getDate() + 1)) {
    if (weekdays.includes(d.getDay())) {
      out.push(task(name, new Date(d.getFullYear(), d.getMonth(), d.getDate(), h).getTime(), mins))
    }
  }
  return out
}

describe('suggestSeries', () => {
  it('finds a Gym series Monday to Saturday at 07:00-07:15', () => {
    const gym = days('Gym', new Date(2026, 9, 26), new Date(2026, 11, 19), [1, 2, 3, 4, 5, 6])
    const [s] = suggestSeries(gym, [], NOW)
    expect(s).toMatchObject({
      name: 'Gym',
      weekdays: [1, 2, 3, 4, 5, 6],
      timeMin: 420,
      durationMin: 15,
    })
    expect(s!.rule).toMatchObject({ unit: 'week', weekdays: [1, 2, 3, 4, 5, 6], timeMin: 420 })
    expect(s!.headId).toBe(gym.at(-1)!.id)
    expect(suggestionText(s!)).toBe('Gym repeats Mon–Sat 07:00–07:15')
  })

  it('turns a rule into future ghosts after the last occurrence', () => {
    const gym = days('Gym', new Date(2026, 9, 26), new Date(2026, 11, 19), [1, 2, 3, 4, 5, 6])
    const s = suggestSeries(gym, [], NOW)[0]!
    const head = gym.at(-1)!
    const next = futureOccurrences({
      rule: s.rule,
      anchorAt: head.start_at!,
      headAt: head.start_at!,
      generated: 0,
      from: at(12, 20, 0),
      to: at(12, 27, 0),
    })
    expect(next.map((t) => new Date(t).getDay())).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('finds a weekday-only pattern and calls a daily one daily', () => {
    const wk = days('Standup', new Date(2026, 10, 2), new Date(2026, 11, 18), [1, 2, 3, 4, 5], 9)
    expect(suggestSeries(wk, [], NOW)[0]!.weekdays).toEqual([1, 2, 3, 4, 5])
    const all = days('Walk', new Date(2026, 10, 2), new Date(2026, 11, 19), [0, 1, 2, 3, 4, 5, 6])
    const [d] = suggestSeries(all, [], NOW)
    expect(d!.rule.unit).toBe('day')
    expect(suggestionText(d!)).toBe('Walk repeats daily 07:00–07:15')
  })

  it('finds the daily habit among longer sessions on other days', () => {
    const gym = days('Gym', new Date(2026, 9, 26), new Date(2026, 11, 19), [1, 2, 3, 4, 5, 6])
    gym.push(
      task('Gym', at(11, 8, 15), 120),
      task('Gym', at(11, 22, 10), 120),
      task('Gym', at(12, 1, 15), 120),
      task('Gym', at(12, 13, 15), 120),
    )
    const [s] = suggestSeries(gym, [], NOW)
    expect(s).toMatchObject({ weekdays: [1, 2, 3, 4, 5, 6], timeMin: 420, durationMin: 15 })
  })

  it('counts a weekday that joined only in the latest weeks (Tuesday)', () => {
    const kept = days('Gym', new Date(2026, 9, 26), new Date(2026, 11, 19), [1, 3, 4, 5, 6])
    // Friday 18 December is a long afternoon session instead of the 07:00 one.
    const fri = kept.findIndex((t) => t.start_at === at(12, 18, 7))
    kept[fri] = task('Gym', at(12, 18, 16), 120)
    const tue = [at(12, 1), at(12, 8), at(12, 15)].map((t) => task('Gym', t, 15))
    const [s] = suggestSeries([...kept, ...tue], [], NOW)
    expect(s!.weekdays).toEqual([1, 2, 3, 4, 5, 6])
    expect(s!.durationMin).toBe(15)
    expect(suggestionText(s!)).toBe('Gym repeats Mon–Sat 07:00–07:15')
    // Two of the last three weeks count; a single Tuesday is not a habit yet.
    expect(suggestSeries([...kept, ...tue.slice(1)], [], NOW)[0]!.weekdays).toEqual([
      1, 2, 3, 4, 5, 6,
    ])
    expect(suggestSeries([...kept, ...tue.slice(2)], [], NOW)[0]!.weekdays).toEqual([1, 3, 4, 5, 6])
  })

  it('tolerates a missed day', () => {
    const gym = days('Gym', new Date(2026, 10, 2), new Date(2026, 11, 19), [1, 2, 3, 4, 5, 6])
    gym.splice(5, 1)
    expect(suggestSeries(gym, [], NOW)).toHaveLength(1)
  })

  it('suggests nothing for irregular tasks', () => {
    const odd = [
      task('Dentist', at(11, 3, 9)),
      task('Dentist', at(11, 17, 15)),
      task('Dentist', at(12, 9, 11)),
      task('Dentist', at(12, 10, 8)),
    ]
    expect(suggestSeries(odd, [], NOW)).toEqual([])
    const times = days('Read', new Date(2026, 10, 2), new Date(2026, 11, 18), [1, 3, 5]).map(
      (t, i) => ({
        ...t,
        start_at: t.start_at! + (i % 4) * 3_600_000,
        due_at: t.due_at! + (i % 4) * 3_600_000,
      }),
    )
    expect(suggestSeries(times, [], NOW)).toEqual([])
  })

  it('needs three occurrences, skips all day tasks, old tasks and existing series', () => {
    expect(
      suggestSeries(
        days('Gym', new Date(2026, 11, 14), new Date(2026, 11, 16), [1, 2, 3]),
        [],
        NOW,
      ),
    ).toEqual([])
    const old = days('Gym', new Date(2026, 0, 5), new Date(2026, 1, 28), [1, 2, 3, 4, 5])
    expect(suggestSeries(old, [], NOW)).toEqual([])
    const gym = days('Gym', new Date(2026, 10, 2), new Date(2026, 11, 18), [1, 3, 5])
    const rec = [{ item_id: gym[3]!.id, deleted_at: null }]
    expect(suggestSeries(gym, rec, NOW)).toEqual([])
    expect(suggestSeries(gym, [{ item_id: gym[3]!.id, deleted_at: 5 }], NOW)).toHaveLength(1)
  })

  it('keeps lists apart', () => {
    const a = days('Gym', new Date(2026, 10, 2), new Date(2026, 11, 18), [1, 3, 5])
    expect(seriesKey('A', ' Gym ')).toBe('A|gym')
    expect(suggestSeries(a, [], NOW)[0]!.key).toBe('L|gym')
  })
})

describe('weekdaysLabel', () => {
  it('writes runs and lists', () => {
    expect(weekdaysLabel([1, 2, 3, 4, 5])).toBe('Mon–Fri')
    expect(weekdaysLabel([0, 1, 2, 3, 4, 5, 6])).toBe('daily')
    expect(weekdaysLabel([1, 3, 5])).toBe('Mon, Wed, Fri')
    expect(weekdaysLabel([0, 6])).toBe('Sat, Sun')
    expect(weekdaysLabel([5, 6, 0])).toBe('Fri–Sun')
  })
})

describe('accepted suggestion keeps its inferred duration', () => {
  const gym = () => {
    const list = days('Gym', new Date(2026, 9, 26), new Date(2026, 11, 14), [1, 2, 3, 4, 5, 6])
    // The latest session ran long; the usual one is 15 minutes.
    const last = new Date(2026, 11, 19, 7).getTime()
    return [...list, task('Gym', last, 30)]
  }
  it('stores the usual duration in the rule', () => {
    const [s] = suggestSeries(gym(), [], NOW)
    expect(s!.durationMin).toBe(15)
    expect(s!.rule.durationMin).toBe(15)
  })
  it('gives ghosts the rule duration, not the head task one', () => {
    const [s] = suggestSeries(gym(), [], NOW)
    const start = at(12, 21, 7)
    const ghost = { seriesId: 'r1', start_at: start, due_at: start + 30 * 60_000 }
    const [out] = applyGhostDurations([ghost], new Map([['r1', s!.rule as RecurrenceRule]]))
    expect(out!.due_at).toBe(start + 15 * 60_000)
    const [same] = applyGhostDurations([ghost], new Map())
    expect(same!.due_at).toBe(start + 30 * 60_000)
  })
})

describe('hidden and archived lists', () => {
  it('ignore tasks of excluded containers', () => {
    const gym = days('Gym', new Date(2026, 9, 26), new Date(2026, 11, 19), [1, 2, 3, 4, 5, 6])
    expect(suggestSeries(gym, [], NOW, new Set(['L']))).toEqual([])
    expect(suggestSeries(gym, [], NOW, new Set(['other']))).toHaveLength(1)
  })
})

describe('ghost suppression', () => {
  const base = { start_at: 1000, deleted_at: null, archived: 0 }
  it('only a live task of the same list and name fills a slot', () => {
    const slots = occupiedSlots([
      { container_id: 'B', name: 'Gym', ...base },
      { container_id: 'A', name: 'Gym', ...base, archived: 1 },
      { container_id: 'A', name: 'Gym', ...base, deleted_at: 5 },
      { container_id: 'C', name: ' gym ', ...base },
    ])
    expect(slots.has(slotKey('A', 'Gym', 1000))).toBe(false)
    expect(slots.has(slotKey('B', 'Gym', 1000))).toBe(true)
    expect(slots.has(slotKey('C', 'Gym', 1000))).toBe(true)
    expect(slots.has(slotKey('B', 'Gym', 2000))).toBe(false)
  })
})

describe('editing a series', () => {
  const weekly: RecurrenceRule = { ...DEFAULT_RULE, unit: 'week', weekdays: [1], timeMin: 420 }
  it('sets days, start, length and when it recurs', () => {
    expect(editedRule(weekly, [1, 3], 480, 30, 'complete')).toMatchObject({
      unit: 'week',
      weekdays: [1, 3],
      timeMin: 480,
      durationMin: 30,
      trigger: 'complete',
    })
    expect(editedRule(weekly, [0, 1, 2, 3, 4, 5, 6], 480, 30).unit).toBe('day')
  })
  it('keeps a monthly rule monthly when there are no days to pick', () => {
    const monthly: RecurrenceRule = { ...DEFAULT_RULE, unit: 'month', monthDay: 'last' }
    expect(editedRule(monthly, null, 540, 45, 'schedule')).toMatchObject({
      unit: 'month',
      monthDay: 'last',
      timeMin: 540,
      durationMin: 45,
      trigger: 'schedule',
    })
  })
})
