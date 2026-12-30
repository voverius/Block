import { expect, it } from 'vitest'
import { title } from './fixture'
import { byYear, type Split } from './years'

const read = (id: string, finished_on: string | null, my_rating: number | null, audio = false) =>
  title(id, {
    state: 'finished',
    finished_on,
    my_rating,
    genres: [id < 'c' ? 'Fantasy' : 'Horror'],
    facts: audio ? { read_as: 'audio' } : {},
  })
const ROWS = [
  read('a', '2025-02-03', 4, true),
  read('b', '2026-05-01', 5, true),
  read('c', '2026-01-09', 2),
  read('d', '2026-05-30', null, true),
  read('e', null, 3),
]
const mine = (t: { my_rating: number | null }) => t.my_rating

it('adds up titles by year, newest first', () => {
  const years = byYear(ROWS, mine, [])
  expect(years.map((y) => [y.key, y.count, y.average, y.audiobooks])).toEqual([
    ['2026', 3, 3.5, 2],
    ['2025', 1, 4, 1],
  ])
})

it('divides a year, the largest group first or in the order asked for', () => {
  const splits: Split[] = [
    { name: 'Genre', of: (t) => t.genres[0]! },
    {
      name: 'Rating',
      of: (t) => (t.my_rating === null ? null : `${t.my_rating}`),
      order: ['5', '4', '3', '2'],
      ratings: true,
    },
    { name: 'Nothing', of: () => null },
  ]
  const [year] = byYear(ROWS, mine, splits)
  expect(year!.parts.map((p) => [p.name, p.rows.map((r) => [r.key, r.count, r.average])])).toEqual([
    [
      'Genre',
      [
        ['Horror', 2, 2],
        ['Fantasy', 1, 5],
      ],
    ],
    [
      'Rating',
      [
        ['5', 1, null],
        ['2', 1, null],
      ],
    ],
  ])
})
