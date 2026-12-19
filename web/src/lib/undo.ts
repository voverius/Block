export interface UndoEntry {
  id: number
  label: string
  run: () => Promise<void>
}

/** Bounded LIFO stack of reversible actions. */
export function createUndo(limit = 50) {
  const stack: UndoEntry[] = []
  const listeners = new Set<(e: UndoEntry | null) => void>()
  let seq = 0
  return {
    push(label: string, run: () => Promise<void>) {
      const e = { id: ++seq, label, run }
      stack.push(e)
      if (stack.length > limit) stack.shift()
      listeners.forEach((l) => l(e))
    },
    async undo(): Promise<string | null> {
      const e = stack.pop()
      if (!e) return null
      await e.run()
      return e.label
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
