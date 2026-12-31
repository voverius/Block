import { goalOutlook, keepKcal, maintainState, type Goal } from '../../lib/goal'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { startingDiets } from '../../lib/targets'
import { DayStrip } from './DayStrip'
import { DietList } from './DietList'
import { GoalCard, type GoalCardProps } from './GoalCard'
import { GoalSheet } from './GoalSheet'

// the frame is a portal, which a static render has no document for
vi.mock('./parts', async (actual) => ({
  ...(await actual<object>()),
  DietSheetFrame: ({ children }: { children: ReactNode }) => children,
}))

vi.mock('../controls', async (actual) => ({
  ...(await actual<object>()),
  DateInput: () => null,
}))

const none = () => {}
const goal = { mode: 'lose' as const, kg: 68, by: null, band: 1, start: 80 }
const card = (p: Partial<GoalCardProps>) =>
  renderToStaticMarkup(
    createElement(GoalCard, {
      goal,
      today: '2026-03-10',
      kcal: 1600,
      eating: p.kcal ?? 1600,
      reachDay: '2026-08-04',
      holding: null,
      reached: false,
      nowKg: 74,
      burns: 2400,
      measured: false,
      startAt: 2400,
      onOpen: none,
      onBurn: none,
      onApply: none,
      onMaintain: none,
      ...p,
    }),
  )
const filled = (html: string) => html.match(/class="btn primary/g)?.length ?? 0

describe('the goal line', () => {
  it('asks for a goal with the one filled button', () => {
    const html = card({ goal: null })
    expect(html).toContain('Set a goal')
    expect(filled(html)).toBe(1)
    expect(html).toContain('Burns about 2,400 a day')
  })

  it('says when the chosen calories get there, and no other calorie figure', () => {
    const html = card({})
    expect(html).toContain('aria-label="Lose to 68 kg"')
    expect(html).toContain('At 1,600 kcal by 4 Aug')
  })

  it('dates an old weight, and says no progress or date from it', () => {
    const html = card({ nowOn: '2025-01-10', kcal: null, onWeigh: none })
    expect(html).toContain('10 Jan 2025')
    expect(html).toContain('No recent weigh-in')
    expect(html).not.toContain('progressbar')
    expect(html).not.toContain('>now<')
  })

  it('holding, or one button for the step', () => {
    const keep = { ...goal, mode: 'maintain' as const }
    const fine = card({
      goal: keep,
      holding: { state: 'holding', kg: 68.4, off: 0, step: 0, kcal: 2500 },
    })
    expect(fine).toContain('Holding')
    expect(filled(fine)).toBe(0)
    const over = card({
      goal: keep,
      kcal: 2500,
      holding: { state: 'above', kg: 69.6, off: 0.6, step: 150, kcal: 2350 },
    })
    expect(over).toContain('0.6 kg above, eat 150 less')
    expect(filled(over)).toBe(1)
  })

  it('says no step that goes against what is already eaten', () => {
    const keep = { ...goal, mode: 'maintain' as const }
    const holding = { state: 'above' as const, kg: 69.6, off: 0.6, step: 150, kcal: 2350 }
    const html = card({ goal: keep, holding, kcal: 1600 })
    expect(html).toContain('0.6 kg above')
    expect(html).not.toContain('eat 150')
    expect(filled(html)).toBe(0)
  })

  it('drops the button once that is what is eaten', () => {
    const keep = { ...goal, mode: 'maintain' as const }
    const holding = { state: 'above' as const, kg: 69.6, off: 0.6, step: 150, kcal: 2350 }
    const html = card({ goal: keep, holding, kcal: 2350 })
    expect(html).toContain('0.6 kg above')
    expect(html).not.toContain('eat 150')
    expect(filled(html)).toBe(0)
  })

  it('shows where he stands, with the way from the start', () => {
    const html = card({})
    expect(html).toContain('74 kg')
    expect(html).toContain('68 kg')
    expect(html).toContain('aria-valuenow="50"')
    expect(card({ goal: { ...goal, start: null } })).not.toContain('progressbar')
  })

  it('maintaining draws the band with the weight it judged', () => {
    const keep = { ...goal, mode: 'maintain' as const }
    const holding = { state: 'holding' as const, kg: 68, off: 0, step: 0, kcal: 2500 }
    const html = card({ goal: keep, holding })
    expect(html).toContain('dt-band')
    expect(html).toContain('left:50%')
    expect(html).not.toContain('74 kg')
  })

  it('a reached goal offers maintaining', () => {
    const html = card({ reached: true })
    expect(html).toContain('68 kg reached')
    expect(html).toContain('Start maintaining')
    expect(filled(html)).toBe(1)
  })
})

describe('diets and days', () => {
  it('lists each diet with its figures', () => {
    const html = renderToStaticMarkup(
      createElement(DietList, {
        diets: startingDiets(),
        weighIns: [],
        today: '2026-03-10',
        todayId: 'keto',
        onOpen: none,
        onNew: none,
      }),
    )
    for (const word of ['High protein', 'Keto', 'Free days', '2,500 kcal', 'Carbs 25'])
      expect(html).toContain(word)
    expect(html.match(/>Today</g)).toHaveLength(1)
  })

  it('names each day of the strip with its diet', () => {
    const html = renderToStaticMarkup(
      createElement(DayStrip, {
        days: [{ date: '2026-03-10', name: 'Keto', colour: '#e8875a', kcal: 1600 }],
        onOpen: none,
      }),
    )
    expect(html).toContain('aria-label="Tue 10 Mar, Keto, 1,600 kcal"')
    expect(html).not.toContain('legend')
  })
})

describe('starting to maintain', () => {
  const reached = { reached: true, nowKg: 68 }

  it('names what will be eaten, and nothing where that is unknown', () => {
    expect(card({ ...reached, startAt: 2620 })).toContain('Start maintaining at 2,620</button>')
    expect(card({ ...reached, startAt: null })).toContain('Start maintaining</button>')
  })

  const sheet = (eats: number | null, mode: 'maintain' | 'lose' = 'maintain') =>
    renderToStaticMarkup(
      createElement(GoalSheet, {
        goal: { ...goal, mode },
        today: '2026-03-10',
        kcal: 1600,
        eat: () => eats,
        nowKg: 68,
        outlook: () => null,
        onSave: none,
        onClose: none,
      }),
    )

  it('says in the goal sheet what Maintain will eat', () => {
    expect(sheet(2620)).toContain('>Maintain diet at 2,620 kcal</p>')
    expect(sheet(null)).not.toContain('Eat ')
    expect(sheet(2620, 'lose')).not.toContain('Eat ')
  })
})

describe('what the burn row and the goal line claim', () => {
  it('says burns about only for a burnt figure, else what holds the weight', () => {
    expect(card({ burns: 2120, measured: true })).toContain('2,120 kcal a day holds your weight')
    expect(card({ burns: 2120, measured: true })).not.toContain('Burns about')
    expect(card({ burns: 2590 })).toContain('Burns about 2,590 a day')
  })

  it('says how late the wished day is, in its own colour', () => {
    const late = card({ goal: { ...goal, by: '2026-05-26' } })
    expect(late).toContain('At 1,600 kcal by 4 Aug, <span class="dt-late">10 weeks late</span>')
    const fine = card({ goal: { ...goal, by: '2026-09-01' } })
    expect(fine).toContain('At 1,600 kcal by 4 Aug')
    expect(fine).not.toContain('late')
  })
})

it('offers no second step right after starting to maintain off the band', () => {
  const keep: Goal = { ...goal, mode: 'maintain', kg: 85, by: null }
  for (const kg of [88, 82]) {
    const scale = ['2026-03-07', '2026-03-08', '2026-03-09'].map((date) => ({ date, kg }))
    const eating = keepKcal(keep, scale, '2026-03-10', 2400)!
    const holding = maintainState(keep, scale, '2026-03-10', 2400)
    const html = card({ goal: keep, holding, eating, kcal: eating })
    expect(html).toContain(kg > 85 ? 'kg above' : 'kg below')
    expect(html).not.toMatch(/>Eat |, eat /)
  }
})

it('finds a reach day past a missed wished day', () => {
  const from = {
    now: 2400,
    usual: 2400,
    burn: 2400,
    eaten: 2400,
    scale: 1,
    kg: 90,
    path: [{ date: '2026-03-10', kg: 90 }],
  }
  const seen = goalOutlook(from as never, { ...goal, kg: 80, by: '2026-07-01' }, 2100, '2026-03-10')
  expect(seen.earliest).toBeNull()
  expect(seen.reached! > '2026-07-01').toBe(true)
})

it('does not move a saved day just by opening the goal', () => {
  const html = renderToStaticMarkup(
    createElement(GoalSheet, {
      goal: { ...goal, by: '2026-03-20' },
      today: '2026-03-10',
      kcal: 1600,
      eat: () => null,
      nowKg: 90,
      outlook: () => ({ reached: null, earliest: '2027-04-14' }),
      onSave: none,
      onClose: none,
    }),
  )
  expect(html).not.toContain('Earliest')
})

it('asks for a weigh-in where the body figures have no weight', () => {
  expect(card({ goal: null, onWeigh: none })).toContain('Weigh in</button>')
  expect(card({ onWeigh: none })).toContain('Weigh in</button>')
  expect(card({})).not.toContain('Weigh in')
})
