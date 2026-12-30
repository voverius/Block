import { describe, expect, it } from 'vitest'
import type { Title } from '../types'
import { planFilms } from './films'
import { marksOf, title } from './fixture'
import { normalizeLibrary, normalizeRun, searchQueued } from './settings'
import { lengthText, seasonsText, splitTenths, tasteText, votesText, yearsText } from './text'

const film = (id: string, more: Partial<Title> = {}) =>
  title(id, { kind: 'movie', rating: 7, votes: 10_000, ...more })
const TODAY = '2026-12-30'
const plan = (films: Title[], marks = marksOf({})) =>
  planFilms(films, marks, normalizeLibrary({}), TODAY)
const ids = (films: Title[]) => films.map((f) => f.id)

describe('film lists', () => {
  const films = [
    film('here'),
    film('seen', { state: 'finished', my_rating: 9, finished_on: '2026-02-01' }),
    film('wish', { state: 'want', rating: 5 }),
    film('like', { state: 'found', facts: { similar_to: ['seen'], taste: 1 } }),
    film('new', { state: 'found', rating: 8, facts: { released_on: '2026-10-01' } }),
    film('old', { state: 'found', facts: { released_on: '2020-10-01' } }),
  ]

  it('put each title where it belongs', () => {
    const p = plan(films)
    expect(ids(p.list('tv'))).toEqual(['here'])
    expect(ids(p.list('tv-get'))).toEqual(['wish', 'like'])
    expect(ids(p.list('tv-new'))).toEqual(['new'])
    expect(ids(p.list('watched'))).toEqual(['seen'])
    expect(p.similarTo(films[3]!)).toBe('Title seen')
  })

  it('leave out what the owner answered, and search too when it is not for them', () => {
    const p = plan(films, marksOf({ like: { dismissed_at: 1 }, wish: { got_at: 1 } }))
    expect(p.list('tv-get')).toEqual([])
    expect(ids(p.search('title'))).not.toContain('like')
  })

  it('keep the watchlist on top whatever its score', () => {
    const p = plan(films)
    expect(p.isWorth(films[2]!, 'tv-get')).toBe(true)
    expect(p.isWorth(film('few', { rating: 9, votes: 100 }), 'tv-new')).toBe(false)
  })

  it('sort by rating plus taste, and shows by their newest episodes', () => {
    const p = plan(films)
    expect(ids(p.sorted([films[4]!, films[3]!, films[0]!], 'sum'))).toEqual(['new', 'like', 'here'])
    const show = film('show', {
      kind: 'show',
      added_on: '2020-01-01',
      facts: { new_episodes_on: '2026-12-29' },
    })
    const movie = film('movie', { added_on: '2026-12-01' })
    expect(ids(p.sorted([movie, show], 'added'))).toEqual(['show', 'movie'])
    expect([p.isNew(show), p.isNew(movie)]).toEqual([true, false])
  })
})

describe('texts', () => {
  it('shorten numbers', () => {
    expect([950, 1000, 1250, 48_300, 1_300_000].map(votesText)).toEqual([
      '950',
      '1k',
      '1.3k',
      '48k',
      '1.3M',
    ])
    expect([0.04, 0.25, -0.21].map(tasteText)).toEqual(['0.0', '+0.3', '−0.2'])
    expect([45, 60, 125].map(lengthText)).toEqual(['45 m', '1 h', '2 h 5 m'])
  })

  it('name the years and seasons of a show', () => {
    const show = (facts: Title['facts']) => film('s', { kind: 'show', year: 2015, facts })
    expect(yearsText(show({}))).toBe('2015–')
    expect(yearsText(show({ last_year: 2019 }))).toBe('2015–2019')
    expect(yearsText(show({ last_year: 2015 }))).toBe('2015')
    expect(seasonsText(show({ seasons_on_drive: { 0: 2, 1: 8, 2: 8, 5: 8 } }))).toBe('S1–2 S5')
  })

  it('split a total so its parts add up to it', () => {
    expect(splitTenths({ a: 0.14, b: 0.14, c: -0.05 }, 0.2)).toEqual({ a: 0.1, b: 0.1, c: 0 })
  })
})

describe('settings', () => {
  it('fall back where a value is no number', () => {
    const s = normalizeLibrary({ minRating: 3.9, star5: 'x', wTaste: 30 })
    expect([s.minRating, s.star5, 'wTaste' in s]).toEqual([3.9, 2, false])
  })

  it('know whether a search still waits for a run', () => {
    const asked = normalizeLibrary({ discoverRequested: 5 })
    expect(searchQueued(asked, normalizeRun({ discovered_at: 4 }))).toBe(true)
    expect(searchQueued(asked, normalizeRun({ discovered_at: 6 }))).toBe(false)
    expect(searchQueued(normalizeLibrary({}), normalizeRun(null))).toBe(false)
  })
})
