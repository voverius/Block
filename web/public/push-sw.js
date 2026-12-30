// Web Push handlers, imported into the generated service worker (see vite.config.ts).
/* global self */

/** Shows only the Desk's questions that still wait, and their number on the app's icon. */
async function keepDesk(waiting) {
  for (const notice of await self.registration.getNotifications())
    if (notice.tag.startsWith('desk-') && !waiting.includes(notice.tag)) notice.close()
  // Not on Android, which counts the notifications itself.
  if ('setAppBadge' in self.navigator)
    await self.navigator.setAppBadge(waiting.length).catch(() => {})
}

self.addEventListener('push', (event) => {
  let data
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: event.data ? event.data.text() : '' }
  }
  const title = data.title || 'Reminder'
  const show = () =>
    self.registration.showNotification(title, {
      body: data.body || '',
      tag: data.tag || title,
      renotify: true,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: data.url || '/' },
    })
  event.waitUntil(
    (async () => {
      if (data.title || !data.desk) await show()
      if (data.desk) await keepDesk(data.desk)
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows[0]
      if (open) {
        await open.focus()
        if ('navigate' in open) await open.navigate(url)
      } else {
        await self.clients.openWindow(url)
      }
    })(),
  )
})
