import { describe, expect, it } from 'vitest'
import { toCsv } from './csv'

describe('toCsv', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(toCsv([['a', 'b,c', 'd"e', 'f\ng', 1]])).toBe('a,"b,c","d""e","f\ng",1\r\n')
  })
})
