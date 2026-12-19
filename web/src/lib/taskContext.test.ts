import { describe, expect, it } from 'vitest'
import { taskContext } from './taskContext'
import type { Container, Item } from './types'

const c = (id: string, name: string, parent_id: string | null) =>
  ({ id, name, parent_id }) as Container
const containers = [c('s', 'Sabbath', null), c('f', 'Medium', 's'), c('l', 'Harmony', 'f')]
const item = (over: Partial<Item>) => ({ container_id: 'l', start_at: null, ...over }) as Item

describe('taskContext', () => {
  it('shows the last two location levels and the planned day', () => {
    const at = new Date(2026, 11, 24, 22, 0).getTime()
    expect(taskContext(item({ start_at: at }), containers)).toBe('Medium / Harmony · Thu 24 Dec')
  })
  it('omits what is unknown', () => {
    expect(taskContext(item({}), containers)).toBe('Medium / Harmony')
    expect(taskContext(item({ container_id: 'x' }), containers)).toBe('')
  })
})
