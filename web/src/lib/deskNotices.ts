/** The notifications about the Desk's questions, as far as the open app has a hand in them. */

const TAG = 'desk-'

/**
 * Takes back what no longer waits, so that phones count right: they count the notifications on
 * the app's icon. Other systems show the number the app gives them.
 */
export async function keepNotices(waiting: string[]): Promise<void> {
  try {
    if ('setAppBadge' in navigator) await navigator.setAppBadge(waiting.length)
    const reg = await navigator.serviceWorker?.getRegistration()
    for (const notice of (await reg?.getNotifications()) ?? [])
      if (notice.tag.startsWith(TAG) && !waiting.includes(notice.tag.slice(TAG.length)))
        notice.close()
  } catch {
    /* not installed, or not allowed */
  }
}
