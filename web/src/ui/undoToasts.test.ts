import { describe, expect, it } from 'vitest'
import { createUndo } from '../lib/undo'
import { createToaster } from './controls/toastStore'
import { undoToasts } from './undoToasts'

function set(single: boolean) {
  const stack = createUndo()
  const store = createToaster(Date.now, () => single)
  undoToasts(stack, store, () => single)
  const undone: number[] = []
  const push = (label: string, n: number) =>
    stack.push(label, async () => void undone.push(n), true)
  return { stack, store, undone, push, texts: () => store.list().map((t) => t.text) }
}

describe('the toasts of the sports and food pages', () => {
  it('shows one, counting the same action again, and Undo takes all of it back', async () => {
    const t = set(true)
    t.push('Beer added', 1)
    t.push('Beer added', 2)
    t.push('Beer added', 3)
    expect(t.texts()).toEqual(['Beer added \u00d7 3'])
    expect(t.store.current()?.action?.keys).toBeUndefined()
    await t.store.act()
    expect(t.undone).toEqual([3, 2, 1])
    expect(t.texts()).toEqual(['Undid: Beer added \u00d7 3'])
  })

  it('starts over after another action, and goes with its withdrawn entries', () => {
    const t = set(true)
    t.push('Beer added', 1)
    t.push('Wine added', 2)
    const last = t.push('Beer added', 3)
    expect(t.texts()).toEqual(['Beer added'])
    t.stack.remove(last)
    expect(t.texts()).toEqual([])
  })

  it('stacks elsewhere', () => {
    const t = set(false)
    t.push('Task deleted', 1)
    t.push('Task deleted', 2)
    expect(t.texts()).toEqual(['Task deleted', 'Task deleted'])
  })
})
