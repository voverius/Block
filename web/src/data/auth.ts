/** Signing in, as far as the client is concerned: the ways in and the way out. */
import { SIGNED_OUT, personHeaders, updateAccount } from '../lib/person'
import { closeShown, dropPush } from '../lib/push'

/** A full page navigation: the server has the page to sign in on, and Google has its own. */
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
  updateAccount(SIGNED_OUT)
  await closeShown()
}

/** The least the server takes (`password::MIN_CHARS`). */
export const MIN_PASSWORD = 10

const REFUSED: Record<string, string> = {
  current: 'That is not your current password',
  length: `Use at least ${MIN_PASSWORD} characters`,
  wait: 'Too many wrong passwords. Try again later.',
  name: 'Add your name first',
  owner: 'The owner has to set a password first',
  https: 'Open Block at its https address to do this',
  password: 'Set a password first, or you could not sign in any more',
  server: 'This account is set on the server',
  'sign in': 'Sign in first',
  'sign in required': 'Sign in first',
}

/** Changes how the person of this page signs in: the answer, or what to say. */
async function change(
  fetcher: typeof fetch,
  url: string,
  method: string,
  body?: unknown,
): Promise<{ body: unknown } | { refused: string }> {
  let res: Response
  try {
    res = await fetcher(url, {
      method,
      headers: { 'Content-Type': 'application/json', ...personHeaders() },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    return { refused: 'Changing this needs a connection' }
  }
  const answer = (await res.json().catch(() => null)) as { error?: unknown } | null
  if (res.ok) return { body: answer }
  return { refused: REFUSED[String(answer?.error)] ?? 'Could not save the change' }
}

/** Sets a password, or replaces the `current` one: null when it did, else what to say. */
export async function savePassword(
  password: string,
  current?: string,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  const done = await change(fetcher, '/api/me/password', 'PUT', { password, current })
  return 'refused' in done ? done.refused : null
}

/** Takes the page to Google, which comes back to Settings: null when it goes, else what to say. */
export async function linkGoogle(fetcher: typeof fetch = fetch): Promise<string | null> {
  const done = await change(fetcher, '/api/me/google', 'POST')
  if ('refused' in done) return done.refused
  const url = (done.body as { url?: unknown } | null)?.url
  if (typeof url !== 'string') return 'Could not reach Google sign-in'
  window.location.assign(url)
  return null
}

/** Takes the Google account off: null when it did, else what to say. */
export async function unlinkGoogle(fetcher: typeof fetch = fetch): Promise<string | null> {
  const done = await change(fetcher, '/api/me/google', 'DELETE')
  return 'refused' in done ? done.refused : null
}
