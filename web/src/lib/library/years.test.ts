import { expect, it } from 'vitest'
import type { Title } from '../types'
import { title } from './fixture'
import { byYear, highlights } from './years'

const read = (id: string, finished_on: string | null, my_rating: number | null, genre = 'War') =>
  title(id, { state: 'finished', finished_on, my_rating, genres: [genre], facts: { price: 10 } })
const stars = (t: Title) => t.my_rating
const genre = (t: Title) => t.genres[0] ?? null

it('adds up titles by year, newest first', () => {
  const years = byYear(
    [
      read('a', '2025-02-03', 4),
      read('b', '2026-05-01', 5),
      read('c', '2026-01-09', 2),
      { ...read('d', '2026-05-30', null), facts: {} },
      read('e', null, 3),
    ],
    stars,
  )
  expect(years.map((y) => [y.key, y.count, y.average, y.price])).toEqual([
    ['2026', 3, 3.5, 20],
    ['2025', 1, 4, 10],
  ])
})

it('names what was read most, liked most and rated best', () => {
  const day = '2026-01-01'
  const rows = [
    ...[2, 3, 2, 3].map((n, i) => read(`w${i}`, day, n)),
    ...[5, 4, 5].map((n, i) => read(`f${i}`, day, n, 'Fantasy')),
    read('one', day, 5, 'Rare'),
    read('none', day, null, 'Rare'),
  ]
  const kind = (t: Title) => (genre(t) === 'War' ? 'Non-fiction' : 'Fiction')
  const h = highlights(rows, { stars, kind, genre })
  expect(h.kinds.map((k) => [k.key, k.count])).toEqual([
    ['Fiction', 5],
    ['Non-fiction', 4],
  ])
  expect(h.genres.map((g) => g.key)).toEqual(['War', 'Fantasy', 'Rare'])
  // Two titles are too few to say that a genre was liked.
  expect(h.liked.map((g) => g.key)).toEqual(['Fantasy', 'War'])
  expect(h.best.slice(0, 3).map((t) => t.id)).toEqual(['f0', 'f2', 'one'])
})
