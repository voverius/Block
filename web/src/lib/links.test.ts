import { describe, expect, it } from 'vitest'
import { linksOf, type LinkRow } from './links'

const link = (
  item_id: string,
  other_item_id: string,
  kind: LinkRow['kind'],
  deleted_at: number | null = null,
): LinkRow => ({ item_id, other_item_id, kind, deleted_at })

describe('linksOf', () => {
  const rows = [
    link('a', 'b', 'depends_on'),
    link('c', 'a', 'depends_on'),
    link('a', 'd', 'linked'),
    link('e', 'a', 'linked'),
    link('a', 'f', 'depends_on', 5),
    link('x', 'y', 'depends_on'),
  ]
  it('splits a task links into waiting on, blocking and linked', () => {
    expect(linksOf(rows, 'a')).toEqual({
      waitingOn: ['b'],
      blocking: ['c'],
      linked: ['d', 'e'],
    })
  })
  it('is empty for a task without links', () => {
    expect(linksOf(rows, 'z')).toEqual({ waitingOn: [], blocking: [], linked: [] })
  })
})
