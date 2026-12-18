import { useEffect } from 'react'
import { tracking } from '../data/tracking'

const CHECK_MS = 15_000

/** Browser notification through the service worker when allowed; always an in-app notice. */
async function show(title: string, body: string, onNotice: (text: string) => void) {
  onNotice(body ? `${title}: ${body}` : title)
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  try {
    const reg = await navigator.serviceWorker?.ready
    if (reg) await reg.showNotification(title, { body, tag: `block-${title}`, icon: '/icons/icon-192.png' })
    else new Notification(title, { body })
  } catch {
    new Notification(title, { body })
  }
}

export async function enableNotifications(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof Notification === 'undefined') return 'unsupported'
  return Notification.permission === 'default' ? Notification.requestPermission()
    : Notification.permission
}

/** Fires due reminders while the app is open (on start, every 15 s and when it regains focus). */
export function useReminderScheduler(onNotice: (text: string) => void): void {
  useEffect(() => {
    let busy = false
    const tick = async () => {
      if (busy) return
      busy = true
      try {
        for (const r of await tracking.takeDueReminders()) {
          await show(r.title || r.itemName || 'Reminder', r.itemName && r.title !== r.itemName ? r.itemName : '', onNotice)
        }
      } finally {
        busy = false
      }
    }
    void tick()
    const t = setInterval(() => void tick(), CHECK_MS)
    const onVis = () => document.visibilityState === 'visible' && void tick()
    document.addEventListener('visibilitychange', onVis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVis) }
  }, [onNotice])
}
