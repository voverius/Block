import { describe, expect, it } from 'vitest'
import {
  correctedBurn,
  expectedPath,
  expectedSince,
  cardLine,
  drawnDate,
  forecast,
  outlook,
  fromLast,
  leadIn,
  monthTicks,
  predict,
  workoutKcalOn,
} from './progress'
import { addDays } from './food'
import type { FoodDay, FoodEntry, FoodPhase, GarminActivity, GarminDay, Workout } from './types'

// Every figure here is invented.
const stamp = { created_at: 1, updated_at: 1, deleted_at: null }
const none = { kcal: null, protein: null, carbs: null, fat: null, fibre: null }
const TODAY = '2026-03-31'
const ago = (n: number) => addDays(TODAY, -n)

const entry = (date: string, kcal: number): FoodEntry => ({
  ...stamp,
  ...none,
  id: `${date}-${kcal}`,
  date,
  time: null,
  slot: null,
  name: 'Invented meal',
  portions: 1,
  kcal,
  alcohol: null,
  recipe_id: null,
  source: 'hand',
  note: null,
})
const yolo = (date: string, kcal = 4000): FoodDay => ({
  ...stamp,
  ...none,
  id: date,
  date,
  kcal: 1600,
  yolo_kcal: kcal,
})
const garmin = (date: string, p: Partial<GarminDay>): GarminDay => ({
  ...stamp,
  id: date,
  date,
  steps: null,
  resting_kcal: null,
  active_kcal: null,
  total_kcal: null,
  weight_kg: null,
  ...p,
})
const activity = (date: string, kcal: number | null, id = `${date}-${kcal}`): GarminActivity => ({
  ...stamp,
  id,
  date,
  type: 'strength_training',
  start: `${date} 18:00:00`,
  seconds: 3600,
  kcal,
  bmr_kcal: null,
  distance_m: null,
  avg_hr: null,
  max_hr: null,
})
const carbsOf = { keto: { value: 25, unit: 'g' }, free: null, high_protein: 'rest' } as const
const phase = (kind: keyof typeof carbsOf, start_date: string, days: number): FoodPhase => ({
  ...stamp,
  ...none,
  id: `${kind}-${start_date}`,
  kind,
  start_date,
  days,
  kcal: 1600,
  rule: {
    name: kind,
    colour: '#5b8def',
    protein: { value: 160, unit: 'g' },
    carbs: carbsOf[kind],
    fat: kind === 'free' ? null : { value: 50, unit: 'g' },
    fibre: { value: 30, unit: 'g' },
  },
})

describe('workout calories', () => {
  const day = garmin(TODAY, { active_kcal: 350 })
  const two = [activity(TODAY, 300), activity(TODAY, 120), activity(ago(1), 900)]
  const run = { ...activity(TODAY, 200), id: 'run', type: 'running' }
  const hand = (p: Partial<Workout> = {}) =>
    ({
      ...stamp,
      type: 'spin',
      day: TODAY,
      kcal: 150,
      garmin_activity_id: null,
      finished_at: 1,
      ...p,
    }) as Workout

  it('sums the day activities, past the day figure too', () => {
    expect(workoutKcalOn(day, [...two, run], TODAY)).toEqual({ weights: 420, cardio: 200 })
  })

  it('adds hand-typed cardio on a day without Garmin', () => {
    expect(workoutKcalOn(undefined, [], TODAY, [hand()])).toEqual({ weights: 0, cardio: 150 })
  })

  it('counts a hand-added cardio and its Garmin activity once', () => {
    const matched = hand({ garmin_activity_id: 'run' })
    expect(workoutKcalOn(day, [run], TODAY, [matched])).toEqual({ weights: 0, cardio: 200 })
  })

  it('takes the resting part out of each activity', () => {
    const one = [{ ...activity(TODAY, 300), bmr_kcal: 90 }]
    expect(workoutKcalOn(day, one, TODAY).weights).toBe(210)
  })

  it('works the resting part out from the day when the activity lacks it', () => {
    // One hour of a 2,400 kcal resting day is 100 kcal.
    const rest = garmin(TODAY, { resting_kcal: 2400 })
    expect(workoutKcalOn(rest, [activity(TODAY, 300)], TODAY).weights).toBe(200)
    expect(workoutKcalOn(rest, [activity(TODAY, 40)], TODAY).weights).toBe(0)
  })

  it('leaves recorded walks and missing figures out', () => {
    const walk = { ...activity(TODAY, 250), type: 'casual_walking' }
    const none = [walk, activity(TODAY, null)]
    expect(workoutKcalOn(day, none, TODAY)).toEqual({ weights: 0, cardio: 0 })
  })
})

describe('expected weight', () => {
  const end = (eaten: number) => expectedPath(104, eaten, 2900, '2027-01-04', '2027-06-20').at(-1)!

  it('matches the known figures for 104 kg from early January to late June', () => {
    expect(end(1900)).toEqual({ date: '2027-06-20', kg: expect.closeTo(87.1, 0) })
    expect(104 - end(2100).kg).toBeCloseTo(13.5, 0)
  })

  it('steps one day at a time and burns 24 kcal less for every kg lost', () => {
    const path = expectedPath(104, 1900, 2900, TODAY, addDays(TODAY, 2))
    const first = 104 - (2900 - 1900) / 7700
    expect(path.map((p) => p.date)).toEqual([TODAY, addDays(TODAY, 1), addDays(TODAY, 2)])
    expect(path[1]!.kg).toBeCloseTo(first, 10)
    expect(path[2]!.kg).toBeCloseTo(first - (2900 - 24 * (104 - first) - 1900) / 7700, 10)
  })

  it('stays where it is once the date has passed', () => {
    expect(expectedPath(80, 1600, 2570, TODAY, ago(1))).toEqual([{ date: TODAY, kg: 80 }])
  })
})

describe('correction by the scale', () => {
  // Weigh-ins losing 0.1 kg a day: eating 1,600 that means burning 2,370.
  const scale = (days = [42, 35, 28, 21, 14, 7, 0]) =>
    days.map((n) => ({ date: ago(n), kg: 80 + 0.1 * n }))
  const daily = Array.from({ length: 42 }, (_, i) => 41 - i)

  it('leans from the watch towards the scale, the more the longer and denser it has weighed', () => {
    const weekly = correctedBurn(1600, 2700, scale([28, 21, 14, 7, 0]), [], TODAY)
    const longer = correctedBurn(1600, 2700, scale(), [], TODAY)
    const often = correctedBurn(1600, 2700, scale(daily), [], TODAY)
    expect(weekly).toBeLessThan(2700)
    expect(longer).toBeLessThan(weekly)
    expect(often).toBeLessThan(longer)
    expect(often).toBeGreaterThan(2370)
  })

  it('never reads the scale as more than 400 kcal from the watch', () => {
    expect(correctedBurn(1600, 3500, scale(daily), [], TODAY)).toBeGreaterThan(3100)
    expect(correctedBurn(1600, 1500, scale(daily), [], TODAY)).toBeLessThan(1900)
  })

  it('keeps the watch with one weigh-in or none in 42 days', () => {
    expect(correctedBurn(1600, 2400, scale([3]), [], TODAY)).toBe(2400)
    expect(correctedBurn(1600, 2400, scale([50, 45]), [], TODAY)).toBe(2400)
  })

  it('keeps the watch while keto or free days, or the week after them, are in the window', () => {
    const at = (p: FoodPhase) => correctedBurn(1600, 2700, scale(), [p], TODAY)
    expect(at(phase('keto', ago(5), 3))).toBe(2700)
    // Ends 48 days ago: its following week reaches the first day of the window.
    expect(at(phase('free', ago(50), 3))).toBe(2700)
    expect(at(phase('free', ago(51), 3))).toBeLessThan(2700)
    expect(at(phase('keto', addDays(TODAY, 1), 3))).toBeLessThan(2700)
    expect(at(phase('high_protein', ago(5), 3))).toBeLessThan(2700)
  })
})

describe('one weigh-in and the figure for the goal date', () => {
  const span = Array.from({ length: 42 }, (_, i) => ago(i + 1))
  const goalDate = addDays(TODAY, 150)
  const figure = (weighed: { date: string; kg: number }[], total_kcal = 2400) =>
    forecast({
      target: 1600,
      entries: span.map((d) => entry(d, 1800)),
      days: [],
      phases: [],
      watch: span.map((d) => garmin(d, { total_kcal })),
      weighIns: weighed.map((w) => ({ ...stamp, id: w.date, ...w })),
      today: TODAY,
      goalDate,
    })!.kg
  const weekly = (days: number[]) => days.map((n) => ({ date: ago(n), kg: 80 + 0.08 * n }))
  const usual = weekly([43, 36, 29, 22, 15, 8, 1])

  it('moves half a kilo at most when a weekly weigh-in is 0.7 kg of water off', () => {
    for (const rows of [usual, weekly([29, 22, 15, 8, 1]), weekly([22, 15, 8, 1])]) {
      rows.forEach((row, i) => {
        for (const water of [-0.7, 0.7]) {
          const off = rows.map((w, j) => (i === j ? { ...w, kg: row.kg + water } : w))
          expect(Math.abs(figure(off) - figure(rows))).toBeLessThan(0.5)
        }
      })
    }
  })

  it('moves half a kilo at most when today’s is added, a fifth one among them', () => {
    for (const rows of [usual, weekly([22, 15, 8, 1])]) {
      for (const water of [-0.7, 0, 0.7]) {
        const more = [...rows, { date: TODAY, kg: 80 + water }]
        expect(Math.abs(figure(more) - figure(rows))).toBeLessThan(0.5)
      }
    }
  })

  it('still follows a scale that stops falling', () => {
    const flat = usual.map((w) => ({ ...w, kg: 81.48 }))
    expect(figure(flat)).toBeGreaterThan(figure(usual))
  })
})

describe('forecast', () => {
  const span = (n: number) => Array.from({ length: n }, (_, i) => ago(i + 1))
  const typed = (date: string, kg: number) => ({ ...stamp, id: date, date, kg })
  const run = (entries: FoodEntry[], watch: GarminDay[], weighed = [typed(ago(3), 80)]) =>
    forecast({
      entries,
      days: [],
      phases: [],
      watch,
      weighIns: weighed,
      today: TODAY,
      goalDate: '2026-05-31',
      target: 1600,
      fixedBurn: watch.length ? undefined : 2400,
    })

  it('draws nothing without a weigh-in or anything that says what is burnt', () => {
    expect(run([], [], [])).toBeNull()
    expect(
      forecast({
        entries: [],
        days: [],
        phases: [],
        watch: [],
        weighIns: [typed(ago(3), 80)],
        today: TODAY,
        goalDate: '2026-05-31',
        target: 1600,
      }),
    ).toBeNull()
  })

  it('takes the real food once seven days count, the day’s target until then', () => {
    const food = (n: number) => span(n).map((d) => entry(d, 2000))
    expect(run(food(6), [])!.eaten).toBe(1600)
    expect(run(food(7), [])!.eaten).toBe(2000)
  })

  it('takes the burn from the watch and corrects it by the scale', () => {
    const watch = span(36).map((d, i) =>
      garmin(d, { total_kcal: 2400, weight_kg: i % 7 ? null : 80 + 0.1 * i }),
    )
    expect(run([], watch, [])!.burn).toBe(2400)
    const read = run(
      span(36).map((d) => entry(d, 1600)),
      watch,
      [],
    )!.burn
    expect(read).toBeLessThan(2400)
    expect(read).toBeGreaterThan(2370)
  })

  it('reads typed weigh-ins along with Garmin’s, a typed one winning, none from later', () => {
    const out = forecast({
      entries: [],
      days: [],
      phases: [],
      watch: [garmin(ago(3), { weight_kg: 81 })],
      weighIns: [typed(ago(3), 80), typed(ago(1), 79), typed(addDays(TODAY, 1), 70)],
      today: TODAY,
      goalDate: '2026-05-31',
      target: 1600,
      fixedBurn: 2400,
    })!
    expect(out.scale).toEqual([
      { date: ago(3), kg: 80 },
      { date: ago(1), kg: 79 },
    ])
    expect(out.now).toBe(79)
  })
})

describe('the expected curve', () => {
  const at = (n: number, kg: number) => ({ date: ago(n), kg })
  const watch = (from: number, total_kcal = 2540) =>
    Array.from({ length: from }, (_, i) => garmin(ago(i + 1), { total_kcal }))
  const ate = (from: number, kcal = 1770) =>
    Array.from({ length: from }, (_, i) => entry(ago(i + 1), kcal))
  const run = (p: Partial<Parameters<typeof expectedSince>[0]>) =>
    expectedSince({
      scale: [at(10, 80)],
      entries: ate(10),
      days: [],
      watch: watch(10),
      from: ago(10),
      today: TODAY,
      ...p,
    })

  it('takes a tenth of a kg off for each day of 770 kcal under, up to yesterday', () => {
    const out = run({})
    expect(out).toHaveLength(11)
    expect(out[0]).toEqual(at(10, 80))
    expect(out[1]!.date).toBe(ago(9))
    expect(out[1]!.kg).toBeCloseTo(79.9)
    expect(out.at(-1)!.date).toBe(TODAY)
    expect(out.at(-1)!.kg).toBeCloseTo(79)
  })

  it('never starts before the first day with both food and watch', () => {
    // a year of weigh-ins, of which only the last twelve weeks have food and watch
    const scale = Array.from({ length: 53 }, (_, i) => at((52 - i) * 7, 80))
    const input = { scale, entries: ate(84), watch: watch(84) }
    const year = run({ ...input, from: ago(365) })
    expect(year[0]).toEqual(at(84, 80))
    expect(year.at(-1)!.kg).toBeCloseTo(80 - 84 / 10)
    const month = run({ ...input, from: ago(30) })
    expect(month[0]!.date).toBe(ago(30))
    expect(month.at(-1)!.kg).toBeCloseTo(80 - 35 / 10)
  })

  it('does not fill the gap between an old weigh-in and the first counted day', () => {
    const out = run({ scale: [at(60, 90), at(5, 80)] })
    expect(out[0]).toEqual(at(5, 80))
    expect(run({ scale: [at(60, 90)] })).toEqual([])
    expect(run({ entries: [], watch: [] })).toEqual([])
  })

  it('leaves from the last weigh-in at or before the window, and is drawn from the window', () => {
    const out = run({
      scale: [at(20, 90), at(12, 80), at(5, 70)],
      entries: ate(12),
      watch: watch(12),
    })
    expect(out[0]!.date).toBe(ago(10))
    const full = run({
      scale: [at(12, 80)],
      entries: ate(12),
      watch: watch(12),
    })
    expect(full[0]!.kg).toBeCloseTo(79.8)
  })

  it('else leaves from the first weigh-in inside the window, and never anchors again', () => {
    const out = run({ scale: [at(8, 80), at(4, 60)] })
    expect(out[0]).toEqual(at(8, 80))
    expect(out.at(-1)!.kg).toBeCloseTo(79.2)
  })

  it('uses the average of the logged days for the others and for days without Garmin', () => {
    // Usable: days 1 to 4 and 10, at 770 under. The rest lack food or a Garmin total.
    const out = run({
      entries: [...ate(4), entry(ago(5), 500), entry(ago(6), 1770), entry(ago(10), 1770)],
      watch: [...watch(5), watch(10).at(-1)!],
    })
    expect(out.at(-1)!.kg).toBeCloseTo(79)
  })

  it('counts a yolo day by its figure', () => {
    const out = run({ days: [yolo(ago(1), 2540 + 7700)] })
    expect(out.at(-1)!.kg).toBeCloseTo(80 - 0.9 + 1)
  })

  it('draws nothing without a weigh-in or without a usable day', () => {
    expect(run({ scale: [] })).toEqual([])
    expect(run({ entries: [] })).toEqual([])
    expect(run({ watch: [] })).toEqual([])
    expect(run({ scale: [at(0, 80)] })).toEqual([at(0, 80)])
  })
})

it('marks the months inside a span', () => {
  expect(monthTicks('2026-12-20', '2027-03-02')).toEqual([
    { date: '2027-01-01', label: 'J' },
    { date: '2027-02-01', label: 'F' },
    { date: '2027-03-01', label: 'M' },
  ])
})

describe('the drawn expected line', () => {
  it('leaves from the last weigh-in and meets the forecast', () => {
    const path = expectedPath(80, 1600, 2570, TODAY, addDays(TODAY, 40))
    const drawn = fromLast(path, { date: ago(1), kg: 79 })
    expect(drawn[0]).toEqual({ date: ago(1), kg: 79 })
    expect(drawn[1]!.kg).toBeCloseTo(path[1]!.kg - 27 / 28)
    expect(drawn[30]).toEqual(path[30])
  })
})

it('draws the scale in from the weigh-in before the window, cut at its edge', () => {
  const at = (n: number, kg: number) => ({ date: ago(n), kg })
  expect(leadIn([at(14, 82), at(6, 78)], ago(10))).toEqual([at(10, 80), at(6, 78)])
  expect(leadIn([at(10, 82), at(6, 78)], ago(10))).toEqual([])
  expect(leadIn([at(6, 78)], ago(10))).toEqual([])
  expect(leadIn([at(14, 82)], ago(10))).toEqual([])
})

describe('predict', () => {
  const run = (p: Partial<Parameters<typeof predict>[0]> = {}) =>
    predict({
      start: 80,
      kcal: 1500,
      burn: 2500,
      today: TODAY,
      goalDate: addDays(TODAY, 30),
      goalKg: 78,
      ...p,
    })

  it('says the weight by the date and the day the goal is reached', () => {
    const out = run()
    expect(out.path).toHaveLength(31)
    expect(out.kg).toBeCloseTo(out.path.at(-1)!.kg)
    expect(out.kg).toBeLessThan(77)
    const day = out.path.find((p) => p.kg <= 78)!.date
    expect(out.reached).toBe(day)
  })

  it('finds a goal that lies past the date', () => {
    const out = run({ goalKg: 70 })
    expect(out.reached! > out.path.at(-1)!.date).toBe(true)
  })

  it('says when a goal is never reached at that rate', () => {
    expect(run({ kcal: 2600 }).reached).toBeNull()
    // the burn falls with the weight, so eating a little under it levels off above the goal
    expect(run({ kcal: 2400, goalKg: 70 }).reached).toBeNull()
  })

  it('knows a goal already reached, and one above the weight', () => {
    expect(run({ goalKg: 80 }).reached).toBe(TODAY)
    expect(run({ goalKg: 82, kcal: 3200 }).reached! > TODAY).toBe(true)
    expect(run({ goalKg: 82 }).reached).toBeNull()
  })
})

describe('one forecast', () => {
  const span = Array.from({ length: 27 }, (_, i) => ago(i + 1))
  const goalDate = addDays(TODAY, 90)
  const usual = forecast({
    target: 1600,
    entries: span.map((d, i) => entry(d, 2103 + (i % 2))),
    days: [],
    phases: [],
    watch: span.map((d) => garmin(d, { total_kcal: 2500, weight_kg: 85 })),
    today: TODAY,
    goalDate,
  })!
  const shown = (typed: number | null) =>
    outlook(usual, { typed, today: TODAY, goalDate, goalKg: 76 })

  it('shows the Food card’s figure untouched, eating above the target', () => {
    expect(usual.eaten).toBeGreaterThan(1600)
    expect(usual.eaten % 10).not.toBe(0)
    expect(shown(null).kg).toBe(usual.kg)
  })

  it('moves once another figure is typed', () => {
    expect(shown(1500).kg).toBeLessThan(usual.kg)
  })

  it('draws a year ahead once the goal date has passed', () => {
    expect(drawnDate(goalDate, TODAY)).toBe(goalDate)
    expect(drawnDate(TODAY, TODAY)).toBe(addDays(TODAY, 365))
    expect(drawnDate(ago(40), TODAY)).toBe(addDays(TODAY, 365))
  })
})

describe('the forecast while maintaining', () => {
  const span = Array.from({ length: 42 }, (_, i) => ago(i + 1))
  const run = (keeps: boolean, target: number | null = 2400) =>
    forecast({
      keeps,
      holds: 2400,
      target,
      entries: span.map((d) => entry(d, 1900)),
      days: [],
      phases: [],
      watch: span.map((d) => garmin(d, { total_kcal: 2500 })),
      weighIns: [{ ...stamp, id: 'w', date: ago(1), kg: 80 }],
      today: TODAY,
      goalDate: addDays(TODAY, 120),
    })!

  it('eats the diet, not the weeks before it, and is flat at what holds the weight', () => {
    const out = run(true)
    expect([out.eaten, out.usual, out.burn]).toEqual([2400, 1900, 2400])
    for (const p of out.path) expect(p.kg).toBeCloseTo(out.path[0]!.kg, 6)
    // the way there is still read from what was eaten
    expect(out.path[0]!.kg).toBe(run(false).path[0]!.kg)
  })

  it('goes on as eaten otherwise, or with nothing to aim at', () => {
    expect(run(false).eaten).toBe(1900)
    expect(run(false).kg).toBeLessThan(run(false).path[0]!.kg)
    expect(run(true, null).eaten).toBe(1900)
  })
})

describe('a forecast held at the band', () => {
  const from = (start: number, eaten: number) =>
    ({ band: [79, 81], eaten, burn: 2400, path: [{ date: '2026-03-10', kg: start }] }) as never
  const by = { today: '2026-03-10', goalDate: '2027-03-10', goalKg: 80 }

  it('stops at the near edge and is flat from there, other calories go on', () => {
    expect(outlook(from(84, 1900), { typed: 1900, ...by }).kg).toBe(81)
    expect(outlook(from(76, 2900), { typed: null, ...by }).kg).toBe(79)
    expect(outlook(from(84, 1900), { typed: 1600, ...by }).kg).toBeLessThan(79)
  })
})

describe('the card looks two weeks ahead', () => {
  const span = Array.from({ length: 27 }, (_, i) => ago(i + 1))
  const made = (goalDate: string) =>
    forecast({
      target: 1600,
      entries: span.map((d) => entry(d, 1900)),
      days: [],
      phases: [],
      watch: span.map((d) => garmin(d, { total_kcal: 2500, weight_kg: 85 })),
      today: TODAY,
      goalDate,
    })!

  it('is the first 14 days of the Prediction line, weights and all', () => {
    const { path } = made(addDays(TODAY, 150))
    const last = { date: ago(2), kg: 86 }
    const line = cardLine(path, last)
    expect(line).toEqual(fromLast(path, last).slice(0, 15))
    expect(line[0]).toEqual(last)
    expect(line.at(-1)!.date).toBe(addDays(TODAY, 14))
  })

  it('has nothing to draw without a path', () => {
    expect(cardLine([], { date: TODAY, kg: 80 })).toEqual([])
  })
})
