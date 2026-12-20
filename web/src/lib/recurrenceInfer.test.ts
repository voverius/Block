import { describe, expect, it } from 'vitest'
import {
  editedRule,
  existingSeries,
  seriesKey,
  suggestSeries,
  suggestionText,
  weekdaysLabel,
} from './recurrenceInfer'
import {
  applyGhostDurations,
  futureOccurrences,
  occurrenceId,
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
    expect(suggestionText(s!)).toBe('Gym repeats Mon–Sat 7:00–7:15')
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
    expect(suggestionText(d!)).toBe('Walk repeats daily 7:00–7:15')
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
    expect(suggestionText(s!)).toBe('Gym repeats Mon–Sat 7:00–7:15')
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

describe('series identity', () => {
  const gym = () => days('Gym', new Date(2026, 9, 26), new Date(2026, 11, 19), [1, 2, 3, 4, 5, 6])
  it('links the pattern tasks and occurrences, never a task that only shares the name', () => {
    const list = gym()
    const rule = { members: list.map((t) => t.id), key: 'L|gym', inferred: true }
    const row = { id: 's1', item_id: list.at(-1)!.id, rule, deleted_at: null }
    const lookalike = task('Gym', at(12, 21, 7))
    const made = { ...task('Gym', at(12, 22, 7)), id: occurrenceId('s1', at(12, 22, 7)) }
    const all = [...list, lookalike, made]
    expect(existingSeries(all, [row], list[0]!.id)?.seriesId).toBe('s1')
    expect(existingSeries(all, [row], made.id)?.headId).toBe(list.at(-1)!.id)
    expect(existingSeries(all, [row], lookalike.id)).toBeNull()
    // A stopped series is gone and its pattern is not suggested again.
    const stopped = { ...row, deleted_at: 9, rule: { ...rule, dismissed: true } }
    expect(existingSeries(all, [stopped], list[0]!.id)).toBeNull()
    expect(suggestSeries(list, [stopped], NOW)).toEqual([])
  })

  it('is confident about a settled routine despite long sessions and a week off', () => {
    // The owner's Gym: 7:00 15m most days, 2h afternoon sessions, nothing 21–30 Nov.
    const morning = [
      ...days('Gym', new Date(2026, 10, 2), new Date(2026, 10, 20), [1, 3, 5]),
      ...days('Gym', new Date(2026, 11, 2), new Date(2026, 11, 17), [0, 1, 2, 3, 4, 5, 6]),
      task('Gym', at(12, 19, 7), 30),
    ]
    const long = [at(11, 3, 15), at(11, 10, 16), at(12, 1, 16), at(12, 18, 16)].map((t) =>
      task('Gym', t, 120),
    )
    const [s] = suggestSeries([...morning, ...long], [], NOW)
    expect(s).toMatchObject({ confident: true, timeMin: 420, durationMin: 15 })
    expect(s!.weekdays).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it("finds the owner's Gym routine from the imported tasks", () => {
    // Month, day, hour, minute, minutes: the Gym tasks of the last 56 days as imported.
    const raw =
      '10 25 12 0 120,10 26 7 0 15,10 27 16 0 120,10 28 7 0 15,10 29 7 0 15,10 30 15 30 120,' +
      '10 31 7 0 15,11 1 10 0 120,11 2 7 0 15,11 3 15 30 120,11 4 7 0 15,11 5 16 30 120,' +
      '11 6 7 0 15,11 7 11 0 120,11 9 16 0 120,11 10 16 0 120,11 11 7 0 15,11 12 16 0 120,' +
      '11 13 7 0 15,11 14 7 0 15,11 15 11 0 120,11 16 7 0 15,11 17 7 0 15,11 18 7 0 15,' +
      '11 19 7 0 15,11 20 7 0 15,12 1 16 0 120,12 2 7 0 15,12 3 7 0 15,12 4 7 0 15,' +
      '12 5 7 0 15,12 6 7 0 30,12 7 7 0 15,12 8 7 0 15,12 9 7 0 15,12 10 7 0 15,12 11 7 0 15,' +
      '12 12 7 0 15,12 13 7 0 15,12 14 7 0 15,12 15 7 0 15,12 16 7 0 15,12 17 7 0 15,' +
      '12 18 16 0 120,12 19 7 0 30'
    const gym = raw.split(',').map((r) => {
      const [m, d, h, min, len] = r.split(' ').map(Number)
      return task('Gym', at(m!, d!, h!, min!), len!)
    })
    const [s] = suggestSeries(gym, [], at(12, 19, 23, 10))
    expect(s).toMatchObject({ confident: true, timeMin: 420, durationMin: 15 })
  })

  it('applies on its own only when the pattern is confident', () => {
    const [s] = suggestSeries(gym(), [], NOW)
    expect(s!.confident).toBe(true)
    expect(s!.rule).toMatchObject({ inferred: true, key: 'L|gym' })
    const few = days('Read', new Date(2026, 11, 9), new Date(2026, 11, 18), [1, 3, 5], 9)
    expect(suggestSeries(few, [], NOW)[0]?.confident).toBe(false)
    // Start times that wander keep it a suggestion.
    const loose = gym().map((t, i) =>
      i % 3 ? t : { ...t, start_at: t.start_at! + 3_600_000, due_at: t.due_at! + 3_600_000 },
    )
    const [l] = suggestSeries(loose, [], NOW)
    expect(l?.confident ?? false).toBe(false)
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
