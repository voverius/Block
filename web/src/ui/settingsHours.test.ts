import { describe, expect, it } from 'vitest'
import { hoursPatch, toggleDay } from './settingsHours'

describe('hoursPatch', () => {
  const cur = { workStart: 420, workEnd: 1080 }
  it('saves a valid start or end as typed', () => {
    expect(hoursPatch(cur, { workStart: 480 })).toEqual({ workStart: 480 })
    expect(hoursPatch(cur, { workEnd: 1200 })).toEqual({ workEnd: 1200 })
  })
  it('moves the end an hour after a start that would invert the window', () => {
    expect(hoursPatch(cur, { workStart: 1100 })).toEqual({ workStart: 1100, workEnd: 1160 })
    expect(hoursPatch(cur, { workStart: 1430 })).toEqual({ workStart: 1430, workEnd: 1440 })
  })
  it('moves the start an hour before an end that would invert the window', () => {
    expect(hoursPatch(cur, { workEnd: 400 })).toEqual({ workEnd: 400, workStart: 340 })
    expect(hoursPatch(cur, { workEnd: 30 })).toEqual({ workEnd: 30, workStart: 0 })
  })
})

describe('toggleDay', () => {
  it('adds and removes a day, keeping the list sorted', () => {
    expect(toggleDay([1, 2], 0)).toEqual([0, 1, 2])
    expect(toggleDay([0, 1, 2], 1)).toEqual([0, 2])
  })
})
