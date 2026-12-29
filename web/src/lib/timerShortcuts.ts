import { useEffect } from 'react'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { isEditable } from './shortcuts'
import { runningEntries } from './timer'

/**
 * Task view Shift+. : stop the timer when it already runs on this task, otherwise start one
 * on it (which stops any timer on another task).
 */
export async function toggleTaskTimer(itemId: string): Promise<void> {
  const running = runningEntries(await db.time_entries.toArray())
  if (running.some((e) => e.item_id === itemId)) await tracking.stopTimer()
  else await tracking.startTimer(itemId)
}

/** Alt+Shift+. starts or stops the timer, Alt+Shift+, resumes the last entry. Works anywhere but in a text field. */
export function useTimerShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return
      // Typing in a field (Alt+Shift+. can type a character) never starts the timer.
      if (isEditable(e.target as Element | null)) return
      if (e.code === 'Period' || e.key === '.' || e.key === '>') {
        e.preventDefault()
        void tracking.toggleTimer()
      } else if (e.code === 'Comma' || e.key === ',' || e.key === '<') {
        e.preventDefault()
        void tracking.resumeLast()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}
