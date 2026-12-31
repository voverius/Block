export interface UndoEntry {
  id: number
  label: string
  /** Announced in a toast: what was changed is gone from the screen (a delete) or is many things. */
  loud: boolean
  run: () => Promise<void>
}

/** Bounded LIFO stack of reversible actions. */
export function createUndo(limit = 50) {
  const stack: UndoEntry[] = []
  const listeners = new Set<(e: UndoEntry | null) => void>()
  const removed = new Set<(id: number) => void>()
  let seq = 0
  return {
    push(label: string, run: () => Promise<void>, loud = false) {
      const e = { id: ++seq, label, loud, run }
      stack.push(e)
      if (stack.length > limit) stack.shift()
      listeners.forEach((l) => l(e))
      return e.id
    },
    /** Withdraws an entry that no longer means anything. */
    remove(id: number) {
      const i = stack.findIndex((e) => e.id === id)
      if (i < 0) return
      stack.splice(i, 1)
      removed.forEach((l) => l(id))
    },
    onRemove(fn: (id: number) => void) {
      removed.add(fn)
      return () => {
        removed.delete(fn)
      }
    },
    async undo(): Promise<UndoEntry | null> {
      const e = stack.pop()
      if (!e) return null
      await e.run()
      return e
    },
    /** Undoes one entry wherever it sits (its own toast's Undo); null when it is gone. */
    async undoEntry(id: number): Promise<UndoEntry | null> {
      const i = stack.findIndex((e) => e.id === id)
      if (i < 0) return null
      const [e] = stack.splice(i, 1)
      await e!.run()
      return e!
    },
    size: () => stack.length,
    subscribe(fn: (e: UndoEntry | null) => void) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
  }
}

export const undoStack = createUndo()
