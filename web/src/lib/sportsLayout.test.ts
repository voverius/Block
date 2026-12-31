import { describe, expect, it } from 'vitest'
import { normalizeSettings } from './settings'
import {
  hideCard,
  hiddenCards,
  normalizeSportsLayout,
  showCard,
  sportsColumns,
  NO_SPORTS_LAYOUT,
} from './sportsLayout'

it('keeps each column count of its own and drops what does not fit', () => {
  const stored = { 1: [['a', 'b', 'a']], 2: [['a']], 3: [['a'], ['b', 'a'], [3]], hidden: ['c'] }
  expect(normalizeSportsLayout(stored)).toEqual({
    1: [['a', 'b']],
    3: [['a'], ['b'], []],
    hidden: ['c'],
  })
})

it('starts at the defaults', () => {
  expect(normalizeSettings(undefined).sportsLayout).toEqual({ hidden: [] })
})

describe('the home cards', () => {
  it('stand in their usual places until moved', () => {
    expect(sportsColumns(NO_SPORTS_LAYOUT, 2)).toEqual([
      ['next', 'food', 'burnt', 'week'],
      ['weight', 'history', 'lifts'],
    ])
    expect(sportsColumns(NO_SPORTS_LAYOUT, 1)).toEqual([
      ['next', 'food', 'burnt', 'week', 'weight', 'history', 'lifts'],
    ])
    expect(sportsColumns(NO_SPORTS_LAYOUT, 3)).toEqual([
      ['next', 'food', 'burnt'],
      ['week', 'history'],
      ['weight', 'lifts'],
    ])
  })

  it('appends what the stored layout lacks and drops what is unknown', () => {
    const stored = { hidden: [], 2: [['lifts', 'gone'], ['next']] }
    expect(sportsColumns(stored, 2)).toEqual([
      ['lifts', 'food', 'burnt', 'week'],
      ['next', 'weight', 'history'],
    ])
  })

  it('hides all but the up next card, and brings one back to its usual column', () => {
    const stored = { hidden: [], 3: [['next', 'lifts'], ['history'], ['weight']] }
    const hidden = hideCard(hideCard(stored, 'lifts'), 'next')
    expect(hiddenCards(hidden)).toEqual(['lifts'])
    expect(sportsColumns(hidden, 3).flat()).not.toContain('lifts')
    expect(sportsColumns(hidden, 3).flat()).toContain('next')
    const back = showCard(hidden, 'lifts')
    expect(sportsColumns(back, 3)[2]).toEqual(['weight', 'lifts'])
  })
})
