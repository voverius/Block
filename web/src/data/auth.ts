/** Signing in, as far as the client is concerned: the ways in and the way out. */
import { SIGNED_OUT, personHeaders, updateAccount } from '../lib/person'
import { closeShown, dropPush } from '../lib/push'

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
  password: 'Set a password first, or you could not sign in any more', // pragma: allowlist secret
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

/**
 * Takes the page to Google to link an account, or for the `picture` of the linked one. It comes
 * back to Settings: null when it goes, else what to say.
 */
async function toGoogle(url: string, fetcher: typeof fetch): Promise<string | null> {
  const done = await change(fetcher, url, 'POST')
  if ('refused' in done) return done.refused
  const to = (done.body as { url?: unknown } | null)?.url
  if (typeof to !== 'string') return 'Could not reach Google sign-in'
  window.location.assign(to)
  return null
}

export const linkGoogle = (fetcher: typeof fetch = fetch) => toGoogle('/api/me/google', fetcher)
export const googlePicture = (fetcher: typeof fetch = fetch) =>
  toGoogle('/api/me/google/picture', fetcher)

/** Takes the Google account off: null when it did, else what to say. */
export async function unlinkGoogle(fetcher: typeof fetch = fetch): Promise<string | null> {
  const done = await change(fetcher, '/api/me/google', 'DELETE')
  return 'refused' in done ? done.refused : null
}
