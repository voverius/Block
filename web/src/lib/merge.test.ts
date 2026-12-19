import { describe, expect, it } from 'vitest'
import { mergeRow, pushPayload, rowKey } from './merge'

const row = (updated: number, name = 'x', extra = {}) => ({
  id: 'a',
  name,
  created_at: 1,
  updated_at: updated,
  deleted_at: null,
  ...extra,
})

describe('mergeRow (last writer wins)', () => {
  it('takes the remote row when there is no local one', () => {
    expect(mergeRow(undefined, row(5))).toEqual({ row: row(5), remoteWon: true })
  })
  it('takes the newer remote row', () => {
    expect(mergeRow(row(5, 'old'), row(6, 'new'))).toEqual({ row: row(6, 'new'), remoteWon: true })
  })
  it('keeps a newer local row', () => {
    expect(mergeRow(row(9, 'mine'), row(6, 'theirs'))).toEqual({
      row: row(9, 'mine'),
      remoteWon: false,
    })
  })
  it('lets the server win ties', () => {
    expect(mergeRow(row(5, 'mine'), row(5, 'theirs')).row.name).toBe('theirs')
  })
  it('applies a newer soft delete', () => {
    const r = mergeRow(row(5), row(8, 'x', { deleted_at: 8 }))
    expect(r.row.deleted_at).toBe(8)
  })
  it('does not let an older soft delete override a newer local edit', () => {
    const r = mergeRow(row(9, 'edited'), row(8, 'x', { deleted_at: 8 }))
    expect(r.row).toMatchObject({ name: 'edited', deleted_at: null })
  })
})

describe('keys and push payload', () => {
  it('builds keys from the table key columns', () => {
    expect(rowKey('items', { id: 'i1' })).toBe('i1')
    expect(rowKey('item_tags', { item_id: 'i', tag_id: 't' })).toBe('i|t')
  })
  it('never sends rev or clickup_id', () => {
    expect(pushPayload({ id: 'a', rev: 4, clickup_id: 'c', name: 'n' })).toEqual({
      id: 'a',
      name: 'n',
    })
  })
})
