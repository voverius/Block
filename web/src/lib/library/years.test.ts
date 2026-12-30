import { expect, it } from 'vitest'
import { title } from './fixture'
import { byYear } from './years'

it('adds up titles by year, newest first, and by month from January', () => {
  const read = (id: string, finished_on: string | null, my_rating: number | null, audio = false) =>
    title(id, {
      state: 'finished',
      finished_on,
      my_rating,
      facts: audio ? { read_as: 'audio' } : {},
    })
  const years = byYear(
    [
      read('a', '2025-02-03', 4, true),
      read('b', '2026-05-01', 5, true),
      read('c', '2026-01-09', 2),
      read('d', '2026-05-30', null, true),
      read('e', null, 3),
    ],
    (t) => t.my_rating,
  )
  expect(years.map((y) => [y.key, y.count, y.average, y.audiobooks])).toEqual([
    ['2026', 3, 3.5, 2],
    ['2025', 1, 4, 1],
  ])
  expect(years[0]!.months.map((m) => [m.key, m.count, m.average])).toEqual([
    ['2026-01', 1, 2],
    ['2026-05', 2, 5],
  ])
})
