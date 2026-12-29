import { describe, expect, it } from 'vitest'
import { matchRanges, matchScore, matches, rankMatches, wordsOf } from './match'

describe('word-prefix matching', () => {
  it('matches the start of any word, case-insensitively', () => {
    expect(matches('ti', 'Time Blocking')).toBe(true)
    expect(matches('bl', 'Time Blocking')).toBe(true)
    expect(matches('BLOCK', 'time blocking')).toBe(true)
    expect(matches('func', 'Functions')).toBe(true)
  })
  it('does not match inside a word', () => {
    expect(matches('ti', 'Functions')).toBe(false)
    expect(matches('unc', 'Functions')).toBe(false)
    expect(matches('ocking', 'Time Blocking')).toBe(false)
  })
  it('needs every query word to start a word of the text', () => {
    expect(matches('time bl', 'Time Blocking')).toBe(true)
    expect(matches('bl ti', 'Time Blocking')).toBe(true)
    expect(matches('time x', 'Time Blocking')).toBe(false)
  })
  it('splits on punctuation and keeps accented letters', () => {
    expect(wordsOf('Sabbath / Next-Functions (v2)')).toEqual(['sabbath', 'next', 'functions', 'v2'])
    expect(matches('má', 'Viaje a Málaga')).toBe(true)
  })
  it('matches everything for an empty query', () => {
    expect(matchScore('  ', 'Anything')).toBe(0)
  })
  it('scores a name prefix best, then a first-word prefix, then other words', () => {
    expect(matchScore('time bl', 'Time Blocking')).toBe(0)
    expect(matchScore('time', 'Time Blocking')).toBe(0)
    expect(matchScore('ti bl', 'Time Blocking')).toBe(1)
    expect(matchScore('bl', 'Time Blocking')).toBe(2)
  })
  it('ranks name-prefix matches first and keeps the order of ties', () => {
    const rows = ['Old blog', 'Functions', 'Blocking', 'Time Blocking', 'Blog']
    expect(rankMatches('bl', rows, (r) => r)).toEqual([
      'Blocking',
      'Blog',
      'Old blog',
      'Time Blocking',
    ])
  })
  it('reports the matched ranges for highlighting', () => {
    expect(matchRanges('bl ti', 'Time Blocking')).toEqual([
      [0, 2],
      [5, 7],
    ])
    expect(matchRanges('', 'Time')).toEqual([])
  })
})
