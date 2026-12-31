import { describe, expect, it } from 'vitest'
import { finds } from './search'

describe('finding by name', () => {
  it.each([
    ['pull up', 'Pull-up'],
    ['pullup', 'Pull-up'],
    ['push-ups', 'Pushup'],
    ['chin up', 'Chin-Ups'],
    ['t bar', 'T-bar row'],
    ['t-bar', 'Seated T Bar row'],
    ['cana', 'Caña'],
    ['jalapeno', 'Jalapeños'],
    ['bench press', 'Barbell bench press'],
    ['bell', 'Dumbbell curl'],
    ['', 'Anything'],
  ])('%s finds %s', (query, name) => expect(finds(query)(name)).toBe(true))

  it.each([
    ['t bar', 'Bent barbell row'],
    ['abs', 'Cable curl'],
    ['squat', 'Lunge'],
  ])('%s does not find %s', (query, name) => expect(finds(query)(name)).toBe(false))
})
