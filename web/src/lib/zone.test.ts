import { afterEach, describe, expect, it } from 'vitest'
import {
  setZone,
  wall,
  wallToMs,
  zoneAddDays,
  zoneDayKey,
  zoneDayStart,
  zoneMsOfDay,
  zoneOffset,
} from './zone'

afterEach(() => setZone(null))

describe('Settings time zone', () => {
  it('reads the wall clock in the chosen zone, not the browser zone', () => {
    const t = Date.UTC(2026, 11, 19, 23, 30)
    setZone('Europe/Madrid')
    expect(zoneDayKey(t)).toBe('2026-12-20')
    expect(wall(t)).toMatchObject({ h: 0, min: 30, wd: 0 })
    setZone('America/New_York')
    expect(zoneDayKey(t)).toBe('2026-12-19')
    expect(wall(t).h).toBe(18)
  })

  it('finds midnight and keeps the wall clock across DST', () => {
    setZone('Europe/Madrid')
    const mid = zoneDayStart(Date.UTC(2026, 11, 19, 12))
    expect(mid).toBe(Date.UTC(2026, 11, 18, 23))
    const sat = wallToMs(2027, 2, 27, 10)
    const sun = zoneAddDays(sat, 1)
    expect(sun - sat).toBe(23 * 3_600_000)
    expect(wall(sun).h).toBe(10)
    expect(zoneOffset(sun)).toBe(2 * 3_600_000)
    // The repeated autumn hour takes its first occurrence.
    expect(wallToMs(2027, 9, 31, 2, 30)).toBe(Date.UTC(2027, 9, 31, 0, 30))
    expect(zoneMsOfDay('2026-12-19')).toBe(Date.UTC(2026, 11, 18, 23))
    expect(zoneMsOfDay('2026-02-30')).toBeNull()
  })
})

describe('moments past the range of Date', () => {
  it('stay invalid instead of throwing, like Date', () => {
    setZone('Europe/Madrid')
    expect(wall(NaN).y).toBeNaN()
    expect(wall(Infinity).d).toBeNaN()
    expect(wallToMs(2026, 0, 1e9)).toBeNaN()
    expect(zoneDayStart(1e300)).toBeNaN()
    expect(zoneAddDays(Date.UTC(2026, 11, 28), 1e9)).toBeNaN()
    expect(zoneMsOfDay('2026-12-28')).toBe(Date.UTC(2026, 11, 27, 23))
  })
})
