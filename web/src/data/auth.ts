/** Google sign-in, as far as the client is concerned: who is in, the way in and the way out. */
import { dropPush } from '../lib/push'

/** A full page navigation: Google's pages cannot open inside the app. */
export const signIn = (loginUrl = '/api/auth/login') => window.location.assign(loginUrl)

/**
 * The signed-in email; null when login is off, nobody is signed in or the server cannot say.
 */
export async function signedInEmail(fetcher: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await fetcher('/api/auth/session', { cache: 'no-store' })
    if (!res.ok) return null
    const body = (await res.json()) as { signed_in?: boolean; email?: string }
    return body.signed_in && body.email ? body.email : null
  } catch {
    return null
  }
}

/**
 * Stops this browser's reminders (which needs the session) and ends the session. Local data
 * stays. Throws when the session cannot be ended, so the caller can say it did not happen.
 */
export async function signOut(fetcher: typeof fetch = fetch): Promise<void> {
  await dropPush(fetcher)
  const res = await fetcher('/api/auth/logout', { method: 'POST' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
}
