import { describe, expect, it } from 'vitest'
import type { Title } from '../types'
import { NO_FILTER, planBooks, type BookFilter } from './books'
import { marksOf, READS, title, volume } from './fixture'
import { normalizeLibrary, type LibrarySettings } from './settings'
import { myStars, tasteModel, tasteOf, type Marks } from './taste'

const NONE = marksOf({})
const plan = (books: Title[], marks: Marks = NONE, patch: Partial<LibrarySettings> = {}) => {
  const s = { ...normalizeLibrary({}), ...patch }
  return planBooks(tasteModel(books, marks, s), marks, s)
}
const ids = (books: Title[]) => books.map((b) => b.id)

describe('taste', () => {
  const liked = title('a', { creators: ['Good'], genres: ['Fantasy'] })
  const other = title('b', { creators: ['Bad'], genres: ['Horror'] })

  it('favours the authors and genres the owner rated high', () => {
    const { parts, fit, authors } = tasteModel([...READS, liked, other], NONE, normalizeLibrary({}))
    expect(parts.get('a')!.author).toBeGreaterThan(0)
    expect(parts.get('b')!.genres).toBeLessThan(0)
    expect(fit!.accuracy).toBeGreaterThan(fit!.plain!)
    expect(authors.map((a) => a.name)).toEqual(['Good', 'Bad'])
  })

  it('tells what one rating changed for the next book by that author', () => {
    const disliked = title('c', { state: 'finished', my_rating: 1, creators: ['New'], genres: [] })
    const model = tasteModel([...READS, disliked, liked], NONE, normalizeLibrary({}))
    const [first] = model.changed(disliked)
    expect(first!.name).toBe('New')
    expect(first!.value).toBeLessThan(0)
    expect(model.changed(liked)).toEqual([])
  })

  it('stops counting what the owner switched off for one book', () => {
    const disliked = title('c', {
      state: 'finished',
      my_rating: 1,
      creators: ['New'],
      genres: ['Fantasy', 'Health'],
    })
    const next = title('d', { creators: ['Other'], genres: ['Health'] })
    const books = [...READS, disliked, next]
    const off = marksOf({ c: { taste_off: ['genre:Health'] } })
    const [on, without] = [NONE, off].map((m) => tasteModel(books, m, normalizeLibrary({})))
    expect(on!.parts.get('d')!.genres).toBeLessThan(without!.parts.get('d')!.genres)
    const effect = (m: typeof on) => m!.changed(disliked).find((c) => c.key === 'genre:Health')!
    expect(effect(on).off).toBe(false)
    expect(effect(without)).toMatchObject({ name: 'Health', off: true })
    expect(effect(without).value).toBeLessThan(0)
    expect(without!.changed(disliked).some((c) => c.key === 'author' && !c.off)).toBe(true)
  })

  it('says nothing before ten books are rated', () => {
    const { parts, fit } = tasteModel([...READS.slice(0, 9), liked], NONE, normalizeLibrary({}))
    expect(fit).toBeNull()
    expect(tasteOf(parts.get('a')!)).toBe(0)
  })

  it('refines a whole star by the half one, unless the star has changed since', () => {
    const read = title('x', { state: 'finished', my_rating: 4 })
    expect(myStars(read, marksOf({ x: { my_rating: 4.5 } }))).toBe(4.5)
    expect(myStars(read, marksOf({ x: { my_rating: 2.5 } }))).toBe(4)
    expect(myStars({ ...read, my_rating: null }, marksOf({ x: { my_rating: 4.5 } }))).toBeNull()
  })

  it('rates a first book partly by the later ones', () => {
    const later = { count: 2, rating: 3, lowest: 2.5 }
    const first = title('f', { facts: { series: { name: 'S', position: 1, later } } })
    const none = { count: 0, rating: null, lowest: null }
    const alone = title('g', { facts: { series: { name: 'T', position: 1, later: none } } })
    const { ranked } = tasteModel([first, alone], NONE, normalizeLibrary({}))
    expect([ranked.get('f'), ranked.get('g')]).toEqual([3.5, 4])
  })

  it('drops an unread edition of a finished book', () => {
    const read = title('1', { state: 'finished', name: 'Same!', creators: ['A'] })
    const copy = title('2', { name: 'same', creators: ['a'] })
    expect(ids(plan([read, copy]).all)).toEqual(['1'])
  })
})

describe('picks', () => {
  const audio = { audio: true, shelf: 201 }

  it('keep good ebooks for reading and the rest for listening', () => {
    const p = plan(
      [
        title('good', { rating: 4.5, facts: { ...audio, ebook: true } }),
        title('fair', { rating: 3.9, facts: { ...audio, ebook: true } }),
        title('none'),
      ],
      NONE,
      { ebookMinTaste: 0 },
    )
    expect(ids(p.ebook)).toEqual(['good'])
    expect(ids(p.audio)).toEqual(['fair'])
  })

  it('never put two of a genre in a row while another one is near', () => {
    const p = plan([
      title('a', { rating: 4.9, facts: audio }),
      title('b', { rating: 4.8, facts: audio }),
      title('c', { rating: 4.1, facts: { audio: true, shelf: 102 } }),
    ])
    expect(ids(p.audio)).toEqual(['a', 'c', 'b'])
  })

  it('leave out queued and waiting books', () => {
    const books = [
      title('queued', { facts: audio }),
      volume('one', 1),
      volume('two', 2, {
        facts: { ...audio, series: { name: 'Saga', position: 2, later: null } },
      }),
      title('free', { facts: audio }),
    ]
    const marks = marksOf({ queued: { queue_pos: 5 } })
    const p = plan(books, marks)
    expect(ids(p.audio)).toEqual(['free'])
    expect(ids(p.queue)).toEqual(['queued'])
    expect(p.waitsFor(books[2]!)?.id).toBe('one')
  })
})

describe('the shelves', () => {
  it('can be narrowed to a genre from Goodreads', () => {
    const p = plan([title('a', { genres: ['Health', 'Science'] }), title('b')])
    expect(ids(p.shelved('all', { kind: '', shelf: null, tag: 'Science' }))).toEqual(['a'])
  })

  it('know waiting volumes and place each after the one it waits for', () => {
    const p = plan([
      volume('two', 2, { rating: 5 }),
      volume('one', 1, { rating: 3 }),
      title('top', { rating: 4 }),
    ])
    const list = p.shelved('all', NO_FILTER)
    expect(ids(list.filter(p.isLater))).toEqual(['two'])
    expect(ids(p.recommended(list))).toEqual(['top', 'one', 'two'])
    expect(ids(p.recommended([list.find((b) => b.id === 'two')!]))).toEqual(['two'])
  })

  it('filter by kind and shelf, and guess the shelf of a book without one', () => {
    const shelved = Array.from({ length: 8 }, (_, i) =>
      title(`h${i}`, { genres: ['War'], facts: { shelf: i < 4 ? 102 : 201 } }),
    )
    const wars = shelved.map((b, i) => (i < 4 ? b : { ...b, genres: ['Magic'] }))
    const guessed = title('g', { genres: ['War'] })
    const p = plan([...wars, guessed])
    expect(p.shelfOf(guessed)).toBe(102)
    expect(p.shelved('all', { kind: 'n', shelf: null })).toHaveLength(5)
    expect(p.shelved('all', { kind: '', shelf: 201 })).toHaveLength(4)
  })

  it('can be narrowed by length and year, without the books that lack them', () => {
    const now = new Date().getFullYear()
    const pages = (id: string, n: number, year: number) => title(id, { year, facts: { pages: n } })
    const p = plan([
      pages('a', 299, now),
      pages('b', 300, now - 9),
      pages('c', 600, now - 10),
      title('d'),
    ])
    const by = (f: Partial<BookFilter>) =>
      ids(p.shelved('all', { ...NO_FILTER, ...f })).sort((x, y) => x.localeCompare(y))
    expect(by({ length: 'short' })).toEqual(['a'])
    expect(by({ length: 'medium' })).toEqual(['b'])
    expect(by({ length: 'huge' })).toEqual(['c'])
    expect(by({ released: 'new' })).toEqual(['a'])
    expect(by({ released: 'decade' })).toEqual(['a', 'b'])
    expect(by({ released: 'older' })).toEqual(['c'])
    expect(by({ length: 'huge', released: 'new' })).toEqual([])
  })

  it('sort by what the card shows', () => {
    const p = plan([
      title('a', { rating: 4.1, votes: 5, added_on: '2026-01-01' }),
      title('b', { rating: 4.9, votes: 1, added_on: '2026-02-01' }),
    ])
    expect(ids(p.sorted(p.all, 'rating'))).toEqual(['b', 'a'])
    expect(ids(p.sorted(p.all, 'votes'))).toEqual(['a', 'b'])
    expect(ids(p.sorted(p.all, 'added'))).toEqual(['b', 'a'])
  })
})

describe('worth getting', () => {
  const found = (id: string, more: Partial<Title> = {}) => title(id, { state: 'found', ...more })

  it('offers found books that are new, good enough and not answered', () => {
    const p = plan(
      [
        title('mine', { name: 'Known', creators: ['Ann Lee'] }),
        found('copy', { name: 'Known: A Novel', creators: ['A. Lee'] }),
        found('weak', { rating: 3.2 }),
        found('rare', { votes: 10 }),
        found('no'),
        found('got'),
        volume('later', 3, { state: 'found' }),
        found('yes', { rating: 4.4 }),
      ],
      marksOf({ no: { dismissed_at: 1 }, got: { got_at: 1 } }),
    )
    expect(ids(p.getting)).toEqual(['yes'])
    expect(p.isWorth(p.getting[0]!)).toBe(true)
  })

  it('finds a dismissed title nowhere, not even by search', () => {
    const p = plan([found('no', { name: 'Zebra' })], marksOf({ no: { dismissed_at: 1 } }))
    expect(p.search('zebra')).toEqual([])
    expect(ids(plan([found('no', { name: 'Zébra' })]).search('ZEBRA author'))).toEqual(['no'])
  })
})

describe('books read', () => {
  const done = (id: string, more: Partial<Title>) => title(id, { state: 'finished', ...more })
  const books = [
    done('old', { finished_on: '2024-03-01', my_rating: 5, rating: 3.9 }),
    done('new', { finished_on: '2026-05-01', my_rating: 3, rating: 4.4, name: 'Second Dawn' }),
    done('mid', { finished_on: '2025-01-01', my_rating: 3 }),
    title('quit', { state: 'dropped', facts: { shelf: 102 } }),
    title('owned'),
  ]
  const { read } = plan(books, marksOf({ new: { my_rating: 3.5 } }))

  it('starts with the last one finished, and puts one without a date last', () => {
    expect(ids(read(NO_FILTER, '', 'read'))).toEqual(['new', 'mid', 'old', 'quit'])
  })
  it('sorts by the owner’s stars, halves included', () => {
    expect(ids(read(NO_FILTER, '', 'mine'))).toEqual(['old', 'new', 'mid', 'quit'])
  })
  it('narrows by words and genre', () => {
    expect(ids(read(NO_FILTER, 'dawn', 'read'))).toEqual(['new'])
    expect(ids(read({ kind: '', shelf: 102 }, '', 'read'))).toEqual(['quit'])
  })
})
