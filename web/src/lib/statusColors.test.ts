import { describe, expect, it } from 'vitest'
import { makeStatusColors } from './statusColors'
import type { Container, StatusDef } from './types'

const c = (id: string, parent: string | null) => ({ id, parent_id: parent }) as Container
const s = (container_id: string, name: string, color: string, type: string, position = 0) =>
  ({ container_id, name, color, type, position, deleted_at: null }) as StatusDef

describe('makeStatusColors', () => {
  const colors = makeStatusColors(
    [
      s('space', 'to do', '#111111', 'open'),
      s('space', 'complete', '#333333', 'closed', 1),
      s('list', 'to do', '#444444', 'open'),
      s('list', 'released', '#666666', 'closed', 1),
    ],
    [c('space', null), c('folder', 'space'), c('list', 'folder'), c('bare', 'folder')],
  )
  it('colours a task from the statuses of its list, else the nearest ancestor', () => {
    const task = (container_id: string, status: string, source_status: string | null) =>
      ({ container_id, status, source_status }) as never
    expect(colors.colorOf(task('list', 'complete', 'released'))).toBe('#666666')
    expect(colors.colorOf(task('bare', 'complete', 'released'))).toBe('#333333')
    expect(colors.colorOf(task('bare', 'todo', null))).toBe('#111111')
  })
  it('builds the status palette of a container', () => {
    expect(colors.paletteOf('list')).toMatchObject({ todo: '#444444', complete: '#666666' })
    expect(colors.paletteOf('unknown')).toMatchObject({ todo: '#87909e', complete: '#2c8c5e' })
    expect(colors.paletteOf(null).todo).toBe('#87909e')
  })
})
