import { useEffect } from 'react'
import { liveQuery } from 'dexie'
import { tracking } from '../data/tracking'
import { db } from '../data/db'
import { showToast } from '../ui/controls/toastStore'
import { ensurePush, keepRegistering, pushActive } from './push'
import { scopedKey } from './person'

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
    const push = keepRegistering((fn) => {
      const sub = liveQuery(() => db.getMeta<number>('lastSync')).subscribe(fn)
      return () => sub.unsubscribe()
    })
    void push.first.then(() => tick())
    const t = setInterval(() => void tick(), CHECK_MS)
    const onVis = () => document.visibilityState === 'visible' && void tick()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      push.stop()
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [onNotice])
}

/**
 * Recurrence needs no background work: a series moves on only when its task is finished
 * (ClickUp). Once synced, this runs the one-time repair of the open copies the earlier engine
 * made for past days, with an Undo toast; it is idempotent, so a later run changes nothing.
 */
export function useSeriesScheduler(): void {
  useEffect(() => {
    let ran = false
    const sub = liveQuery(() => db.getMeta<number>('lastSync')).subscribe((at) => {
      if (at == null || ran) return
      ran = true
      void repairOnce()
    })
    return () => sub.unsubscribe()
  }, [])
}

/**
 * Runs `repairSeries` and says what it did, one toast per series, each with Undo. Tabs share
 * the local database, so a lock lets only one of them repair (and toast); the next finds
 * nothing left to do.
 */
export async function repairOnce(): Promise<void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  const done = locks
    ? await locks.request(scopedKey('block-series-repair'), () => tracking.repairSeries())
    : await tracking.repairSeries()
  for (const { plan, name, announce } of done) {
    if (!announce) continue
    const n = plan.remove.length
    showToast({
      text: `${name}: removed ${n} extra ${n === 1 ? 'copy' : 'copies'} for past days`,
      action: { label: 'Undo', run: () => void tracking.undoRepair(plan.seriesId) },
    })
  }
}
