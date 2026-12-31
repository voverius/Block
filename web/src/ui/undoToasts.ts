/** The toasts of the undo stack's loud entries. */
import type { createUndo } from '../lib/undo'
import { onSportsPage, type Toaster } from './controls/toastStore'

/**
 * Shows each loud entry with its Undo. On the sports and food pages the same action again takes
 * the place of its toast and counts up ("Beer added × 3"); its Undo then takes back all of them.
 */
export function undoToasts(
  stack: ReturnType<typeof createUndo>,
  store: Toaster,
  single: () => boolean = onSportsPage,
) {
  let run: { label: string; ids: number[]; toast: number } | null = null
  const shown = new Map<number, number>()
  const times = (label: string, n: number) => (n > 1 ? `${label} \u00d7 ${n}` : label)
  const offPush = stack.subscribe((e) => {
    if (!e?.loud) return
    const again =
      single() && run?.label === e.label && store.list().some((t) => t.id === run!.toast)
    const ids = again ? [...run!.ids, e.id] : [e.id]
    if (again) store.dismiss(run!.toast)
    const text = times(e.label, ids.length)
    const undo = async () => {
      let done = 0
      for (const id of [...ids].reverse()) if (await stack.undoEntry(id)) done++
      if (done) store.show({ text: `Undid: ${times(e.label, done)}` })
    }
    // Ctrl Z takes back one only, so a counted toast does not name it.
    const toast = store.show({
      text,
      action: { label: 'Undo', keys: ids.length > 1 ? undefined : 'Ctrl Z', run: undo },
    })
    run = { label: e.label, ids, toast }
    ids.forEach((id) => shown.set(id, toast))
  })
  const offRemove = stack.onRemove((id) => {
    const toast = shown.get(id)
    if (toast !== undefined) store.dismiss(toast)
  })
  return () => {
    offPush()
    offRemove()
  }
}
