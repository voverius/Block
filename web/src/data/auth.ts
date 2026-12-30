/** Google sign-in, as far as the client is concerned: who is in, the way in and the way out. */
import { updateAccount } from '../lib/person'
import { closeShown, dropPush } from '../lib/push'

/** A full page navigation: Google's pages cannot open inside the app. */
export const signIn = (loginUrl = '/api/auth/login') => window.location.assign(loginUrl)

/**
 * Stops this browser's reminders (which needs the session), ends the session and closes the
 * notifications on screen. Local data stays. Throws when the session cannot be ended, so the caller
 * can say it did not happen.
 */
export async function signOut(fetcher: typeof fetch = fetch): Promise<void> {
  await dropPush(fetcher)
  const res = await fetcher('/api/auth/logout', { method: 'POST' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  updateAccount({ email: null })
  await closeShown()
}
