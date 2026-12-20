import { useEffect } from 'react'
import { liveQuery } from 'dexie'
import { tracking } from '../data/tracking'
import { db } from '../data/db'
import { settingsStore } from '../data/settings'
import { showToast } from '../ui/controls/toastStore'
import { patternText, suggestSeries } from './recurrenceInfer'
import { unpickableIds } from './tree'
import { askSeriesFocus } from './seriesFocus'
import { router } from './route'
import { ensurePush, pushActive } from './push'

const CHECK_MS = 15_000

/** Browser notification through the service worker when allowed; always an in-app notice. */
async function show(
  title: string,
  body: string,
  itemId: string | null,
  onNotice: (text: string) => void,
) {
  onNotice(body ? `${title}: ${body}` : title)
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  try {
    const reg = await navigator.serviceWorker?.ready
    if (reg)
      await reg.showNotification(title, {
        body,
        tag: `block-${title}`,
        icon: '/icons/icon-192.png',
        data: { url: itemId ? `/?task=${itemId}` : '/' },
      })
    else new Notification(title, { body })
  } catch {
    new Notification(title, { body })
  }
}

export async function enableNotifications(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof Notification === 'undefined') return 'unsupported'
  const permission =
    Notification.permission === 'default'
      ? await Notification.requestPermission()
      : Notification.permission
  if (permission === 'granted') await ensurePush()
  return permission
}

/**
 * Fires due reminders while the app is open (on start, every 15 s and when it regains focus).
 * When this browser is subscribed to server Web Push the server notifies instead (also with the
 * app closed), so the in-app path stays silent to avoid showing each reminder twice.
 */
export function useReminderScheduler(onNotice: (text: string) => void): void {
  useEffect(() => {
    let busy = false
    const tick = async () => {
      if (busy || pushActive()) return
      busy = true
      try {
        for (const r of await tracking.takeDueReminders()) {
          await show(
            r.title || r.itemName || 'Reminder',
            r.itemName && r.title !== r.itemName ? r.itemName : '',
            r.item_id,
            onNotice,
          )
        }
      } finally {
        busy = false
      }
    }
    void ensurePush().then(() => tick())
    const t = setInterval(() => void tick(), CHECK_MS)
    const onVis = () => document.visibilityState === 'visible' && void tick()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [onNotice])
}

/** Moves on-schedule recurring series along while the app is open (start, every 15 s, focus). */
export function useSeriesScheduler(): void {
  useEffect(() => {
    let busy = false
    let again = false
    const tick = async (): Promise<void> => {
      // A tick asked for while one runs follows it, so a sync's tick is never lost.
      if (busy) {
        again = true
        return
      }
      busy = true
      try {
        await applyConfidentSeries()
        await tracking.advanceSchedules()
      } finally {
        busy = false
      }
      if (again) {
        again = false
        await tick()
      }
    }
    void tick()
    const t = setInterval(() => void tick(), CHECK_MS)
    const onVis = () => document.visibilityState === 'visible' && void tick()
    document.addEventListener('visibilitychange', onVis)
    // A first sync on a new device brings the tasks: look for series right after it.
    let synced = false
    const sub = liveQuery(() => db.getMeta<number>('lastSync')).subscribe((at) => {
      if (at == null || synced) return
      synced = true
      void tick()
    })
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
      sub.unsubscribe()
    }
  }, [])
}

/**
 * Applies the series Block is confident about (screens §1): future occurrences appear with no
 * setup step, and one toast per new series offers Undo. Waits for a first sync, so a device
 * never re-applies a series the owner already undid elsewhere.
 */
export async function applyConfidentSeries(now = Date.now()): Promise<void> {
  if ((await db.getMeta<number>('lastSync')) == null) return
  const [items, recurrences, containers] = await Promise.all([
    db.items.toArray(),
    db.recurrences.toArray(),
    db.containers.toArray(),
  ])
  const found = suggestSeries(items, recurrences, now, unpickableIds(containers))
  for (const s of found.filter((x) => x.confident)) {
    const id = await tracking.applyInferred(s)
    if (!id) continue
    const { timeFormat } = await settingsStore.load()
    const pattern = patternText(s.weekdays, s.timeMin, s.durationMin, timeFormat)
    showToast({
      text: `${s.name} now repeats ${pattern}`,
      action: { label: 'Undo', run: () => void tracking.dismissSeries(id) },
      secondary: { label: 'Edit', run: () => openRepeat(s.headId) },
    })
  }
}

/** Event the task modal listens to so it opens its Repeat popover for `detail` (an item id). */
export const OPEN_REPEAT_EVENT = 'block:open-repeat'

/** Opens the series' task with its Repeat popover (the auto-repeat toast's Edit). */
export function openRepeat(itemId: string): void {
  askSeriesFocus(itemId)
  router.openTask(itemId)
  // The modal mounts on the next frames; it then opens Repeat for this task.
  setTimeout(
    () => window.dispatchEvent(new CustomEvent(OPEN_REPEAT_EVENT, { detail: itemId })),
    300,
  )
}
