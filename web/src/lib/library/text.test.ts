import { expect, it } from 'vitest'
import { shortName } from './text'

it('leaves a subtitle out, but not what tells volumes apart', () => {
  expect(shortName('The Long Road: A True Story of Walking')).toBe('The Long Road')
  expect(shortName('Hearts: Volume One')).toBe('Hearts: Volume One')
  expect(shortName('Tides: Book 2')).toBe('Tides: Book 2')
  expect(shortName('Walls: Book One of the Tower')).toBe('Walls: Book One of the Tower')
  expect(shortName('Paper: Booksellers and Their Towns')).toBe('Paper')
})
