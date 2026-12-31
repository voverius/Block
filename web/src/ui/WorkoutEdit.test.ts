import { describe, expect, it, vi } from 'vitest'
import { saveOnLeave } from './WorkoutEdit'

const row = { id: 'r', exercise_id: 'plank', sets: 3, reps_min: 8, reps_max: 12, weight: null }
const was = { id: 'push1', name: 'Push', group: 'Push', exercises: [row] }

const left = async (to: Parameters<typeof saveOnLeave>[1], gone = false, from = was) => {
  const save = vi.fn(async () => 'id')
  await saveOnLeave(from, to, save, gone)
  return save.mock.calls as unknown[][]
}

describe('leaving the workout form', () => {
  it('saves a change, offering Undo', async () => {
    const to = { ...was, name: 'Push A' }
    expect(await left(to)).toEqual([[to, 'Workout saved']])
    expect(await left({ ...was, exercises: [] })).toHaveLength(1)
  })
  it('writes nothing unchanged, deleted, or new and empty', async () => {
    expect(await left({ ...was, exercises: [{ ...row }] })).toEqual([])
    expect(await left({ ...was, name: 'x' }, true)).toEqual([])
    const blank = { id: undefined as never, name: '', group: '', exercises: [] }
    expect(await left({ ...blank, name: 'Arms' }, false, blank)).toEqual([])
  })
})
