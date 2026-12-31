import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays } from '../lib/food'
import type { Goal } from '../lib/goal'
import { WeightCard } from './WeightCard'

// Every figure here is invented.
const TODAY = '2026-03-31'
let goal: Goal | null = null
let weighed = [-20, -9, -1]

vi.mock('./dietData', () => ({
  useDietData: () => ({
    ready: true,
    today: TODAY,
    goal,
    data: {
      phases: [],
      entries: [],
      days: [],
      watch: [],
      weighIns: weighed.map((n) => ({
        id: String(n),
        date: addDays(TODAY, n),
        kg: 80,
        created_at: 1,
        updated_at: 1,
        deleted_at: null,
      })),
      burn: { source: 'typed', height: null, birthYear: null, sex: null, typed: 2400 },
    },
  }),
}))

const html = (ahead = true) => renderToStaticMarkup(createElement(WeightCard, { ahead }))
/** The words under the chart, and where the dotted line and the axis end. */
const read = (out: string) => ({
  words: /kcal[^<]*: ([\d.]+) kg by ([^<]+)</.exec(out),
  marks: [
    ...out.matchAll(/<text x="[\d.]+" y="[\d.]+" text-anchor="(?:start|middle|end)">([^<]*)</g),
  ]
    .map((m) => m[1]!)
    .filter((t) => !/^[\d,.]+$/.test(t)),
  line: /<g class="wc-coming"><path d="([^"]*)"/.exec(out)?.[1] ?? '',
})
const lose = (by: number): Goal => ({
  mode: 'lose',
  kg: 70,
  by: addDays(TODAY, by),
  band: 1,
  start: 80,
})

beforeEach(() => {
  goal = null
  weighed = [-20, -9, -1]
})

describe('the weight card ahead', () => {
  it.each([
    ['no goal', null],
    ['a goal months away', lose(200)],
    ['a goal days away', lose(5)],
    ['maintaining', { ...lose(0), mode: 'maintain', kg: 80, by: null } as Goal],
  ])('says the date the line ends on: %s', (_, g) => {
    goal = g
    const { words, marks } = read(html())
    expect(words![2]).toBe('14 Apr')
    expect(marks).toEqual(['1 Mar', 'Today', '14 Apr'])
  })

  it('draws 15 days and the weigh-in it leaves from, whatever the goal date', () => {
    goal = lose(200)
    expect(read(html()).line.match(/[ML]/g)).toHaveLength(15)
  })

  it('says when an old weight was, and foresees nothing from it', () => {
    weighed = [-300]
    const out = html()
    expect(out).toContain('Weighed 4 Jun 2025')
    expect(out).toContain('Add today’s weight')
    expect(out).not.toContain('<svg class="ch')
    expect(read(out).words).toBeNull()
    expect(read(out).line).toBe('')
  })

  it('starts afresh after a long gap: no change this month, no line from back then', () => {
    weighed = [-300, 0]
    const out = html()
    expect(out).toContain('80.0 kg')
    expect(out).not.toContain('this month')
    expect(out).not.toMatch(/wc-lead"><path d="[^"]/)
  })

  it('draws and says nothing ahead without the flag, and marks no day twice', () => {
    const { words, marks, line } = read(html(false))
    expect(words).toBeNull()
    expect(line).toBe('')
    expect(marks).toEqual(['1 Mar', '16 Mar', 'Today'])
  })
})
