/** Web Push client: subscribe this browser so the server can notify when the app is closed. */
import { confirmPerson } from '../data/session'
import { isServed, personHeaders } from './person'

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

let onSignedOut: ((res: Response) => void) | undefined
/** What to do when the server answers 401 (set once by app.ts). */
export const setOnPushSignedOut = (fn: (res: Response) => void) => (onSignedOut = fn)

/** A response, after reporting a missing sign-in. */
function checked(res: Response): Response {
  if (res.status === 401) onSignedOut?.(res.clone())
  return res
}

/** A stalled request must not keep the next attempt or a sign-out waiting. */
const PUSH_TIMEOUT_MS = 10_000

/**
 * Removes this browser's subscription, from the server and from the browser. Neither failing
 * stops the sign-out or switch this is part of: a server that was not told learns it from the
 * push service, which answers the next reminder with "gone".
 */
export async function dropPush(fetcher: typeof fetch = fetch): Promise<void> {
  if (!pushSupported()) return
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = await reg?.pushManager.getSubscription()
    if (!sub) return
    const told = fetcher('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...personHeaders() },
      body: JSON.stringify({ endpoint: sub.endpoint }),
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
    }).catch(() => undefined)
    await Promise.all([told, sub.unsubscribe()])
    active = false
  } catch {
    // The browser keeps its subscription; leaving matters more.
  }
}

let left = false
/**
 * This browser is about to change person: ends the reminders of this one and closes those shown.
 * The page registers nobody from here on; the next one does it for its own person.
 */
export async function leavePush(fetcher: typeof fetch = fetch): Promise<void> {
  left = true
  await Promise.all([dropPush(fetcher), closeShown()])
}

/** Closes every notification and takes the number off the app's icon. */
export async function closeShown(): Promise<void> {
  if (!pushSupported()) return
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    for (const shown of (await reg?.getNotifications()) ?? []) shown.close()
    if ('setAppBadge' in navigator) await navigator.setAppBadge(0)
  } catch {
    // They stay until they are dismissed.
  }
}

/**
 * Subscribes (or re-registers the existing subscription) with the server. Needs granted
 * notification permission and a reachable server; resolves false otherwise.
 */
export async function ensurePush(fetcher: typeof fetch = fetch): Promise<boolean> {
  if (left || !pushSupported() || Notification.permission !== 'granted') return false
  // An older server would send this browser the owner's reminders.
  if (!isServed() && (await confirmPerson(fetcher))) return false
  try {
    const reg = await navigator.serviceWorker.ready
    let sub = await reg.pushManager.getSubscription()
    if (!sub) {
      const res = checked(
        await fetcher('/api/push/key', {
          headers: personHeaders(),
          signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
        }),
      )
      if (!res.ok) return false
      const { key } = (await res.json()) as { key: string }
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToBytes(key),
      })
    }
    const res = checked(
      await fetcher('/api/push/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...personHeaders() },
        body: JSON.stringify(sub.toJSON()),
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
      }),
    )
    active = res.ok
    return active
  } catch {
    return false
  }
}

/**
 * Registers this browser for the person of the page, trying again on `online` and after each
 * sync until it has once: until then the server may still notify whoever used it before.
 */
export function keepRegistering(onSync: (fn: () => void) => () => void) {
  let done = false
  let busy = false
  const attempt = async () => {
    if (done || busy || pushActive()) return
    busy = true
    done = await ensurePush()
    busy = false
  }
  const again = () => void attempt()
  const first = attempt()
  window.addEventListener('online', again)
  const unsubscribe = onSync(again)
  const stop = () => {
    window.removeEventListener('online', again)
    unsubscribe()
  }
  return { first, stop }
}
