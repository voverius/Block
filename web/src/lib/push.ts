/** Web Push client: subscribe this browser so the server can notify when the app is closed. */

export function urlBase64ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const padded = text
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(text.length / 4) * 4, '=')
  const raw = atob(padded)
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export function pushSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window
  )
}

/** True once this browser has a server-registered subscription: the server then notifies. */
let active = false
export const pushActive = () => active

/**
 * Subscribes (or re-registers the existing subscription) with the server. Needs granted
 * notification permission and a reachable server; resolves false otherwise.
 */
export async function ensurePush(fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false
  try {
    const reg = await navigator.serviceWorker.ready
    let sub = await reg.pushManager.getSubscription()
    if (!sub) {
      const res = await fetcher('/api/push/key')
      if (!res.ok) return false
      const { key } = (await res.json()) as { key: string }
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToBytes(key),
      })
    }
    const res = await fetcher('/api/push/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(sub.toJSON()),
    })
    active = res.ok
    return active
  } catch {
    return false
  }
}
