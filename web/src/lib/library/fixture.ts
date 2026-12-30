import type { Title, TitleMark } from '../types'
import type { Marks } from './taste'

const STAMPS = { created_at: 1, updated_at: 1, deleted_at: null }

/** A made-up title for tests; an owned book unless told otherwise. */
export const title = (id: string, more: Partial<Title> = {}): Title => ({
  id,
  kind: 'book',
  state: 'owned',
  name: `Title ${id}`,
  creators: [`Author ${id}`],
  genres: [],
  year: null,
  about: null,
  rating: 4,
  votes: 1000,
  my_rating: null,
  added_on: null,
  finished_on: null,
  facts: {},
  ...STAMPS,
  ...more,
})

export const volume = (id: string, position: number, more: Partial<Title> = {}) =>
  title(id, { facts: { shelf: 201, series: { name: 'Saga', position, later: null } }, ...more })

export const marksOf = (rows: Record<string, Partial<TitleMark>>): Marks =>
  new Map(
    Object.entries(rows).map(([title_id, row]) => [
      title_id,
      {
        title_id,
        queue_pos: null,
        snoozed_at: null,
        dismissed_at: null,
        got_at: null,
        my_rating: null,
        taste_off: null,
        ...STAMPS,
        ...row,
      },
    ]),
  )

/** Finished books: "Good" authors and Fantasy were liked, "Bad" ones and Horror were not. */
export const READS: Title[] = Array.from({ length: 20 }, (_, i) =>
  title(`r${i}`, {
    state: 'finished',
    creators: [i % 2 ? 'Good' : 'Bad'],
    genres: ['Fiction', i % 2 ? 'Fantasy' : 'Horror'],
    rating: 3.8 + (i % 5) / 10,
    votes: 100 * (i + 1),
    my_rating: i % 2 ? 5 : 2,
  }),
)
