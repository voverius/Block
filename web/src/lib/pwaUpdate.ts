/**
 * Keeps an open app on the newest deploy. The browser only looks for a new service worker on
 * navigation (and about once a day), so a tab left open kept the old build. The app asks itself:
 * on load, when the window gets focus or becomes visible and every minute. When the new worker
 * takes control the page reloads once; with unsaved text open it offers "Reload" instead and
 * reloads at the next navigation.
 */

export const CHECK_MS = 60_000
/** A second reload this soon after one is a loop, not an update. */
export const LOOP_GUARD_MS = 30_000
export const RELOAD_KEY = 'block.pwa.reloadedAt'

export type ReloadPlan = 'reload' | 'defer' | 'skip'

/** What to do when a new build took control: reload, wait for a calm moment, or do nothing. */
export function planReload(o: {
  busy: boolean
  lastReloadAt: number | null
  now: number
}): ReloadPlan {
  if (o.lastReloadAt !== null && o.now - o.lastReloadAt < LOOP_GUARD_MS) return 'skip'
  return o.busy ? 'defer' : 'reload'
}

/** The parts of an element `isBusy` looks at (so it runs without a DOM in tests). */
export interface FieldLike {
  tagName: string
  type?: string
  value?: string
  isContentEditable?: boolean
  textContent?: string | null
}
export interface DocLike {
  activeElement: FieldLike | null
  /** The text fields inside open dialogs. */
  dialogFields: () => FieldLike[]
}

const TEXT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number'])

/** A text field with something typed in it. */
export function hasText(f: FieldLike | null): boolean {
  if (!f) return false
  const tag = f.tagName.toUpperCase()
  if (tag === 'TEXTAREA') return (f.value ?? '').trim() !== ''
  if (tag === 'INPUT') return TEXT_TYPES.has(f.type ?? '') && (f.value ?? '').trim() !== ''
  return !!f.isContentEditable && (f.textContent ?? '').trim() !== ''
}

/** Unsaved content: the focused field, or any field of an open dialog, has text in it. */
export const isBusy = (doc: DocLike): boolean =>
  hasText(doc.activeElement) || doc.dialogFields().some(hasText)

/** The live document as a `DocLike`. */
export function liveDoc(d: Document = document): DocLike {
  return {
    activeElement: d.activeElement as HTMLElement | null,
    dialogFields: () =>
      Array.from(
        d.querySelectorAll<HTMLElement>(
          '[role="dialog"] input, [role="dialog"] textarea, [role="dialog"] [contenteditable="true"]',
        ),
      ),
  }
}

export interface UpdateEnv {
  now: () => number
  busy: () => boolean
  reload: () => void
  /** Reload that first drops the service worker and its caches, so the shell is fetched fresh. */
  hardReload: () => void
  /** Offers a reload the user can take; called once per deferred update. */
  offer: (reload: () => void) => void
  /** A refused build is still refused right after a reload: say so once, never loop. */
  stuck: () => void
  lastReloadAt: () => number | null
  markReloaded: (at: number) => void
}

/**
 * Decides and acts when a new build has taken control (`newBuild`) or the server refused this
 * one with 426 (`stale`); `retry` re-checks a deferred one. Queued edits live in IndexedDB, so a
 * reload never loses them.
 */
export function makeUpdater(env: UpdateEnv) {
  let waiting: 'soft' | 'hard' | null = null
  let told = false
  const go = () => {
    const hard = waiting === 'hard'
    env.markReloaded(env.now())
    if (hard) env.hardReload()
    else env.reload()
  }
  function retry(): ReloadPlan | null {
    if (!waiting) return null
    const plan = planReload({
      busy: env.busy(),
      lastReloadAt: env.lastReloadAt(),
      now: env.now(),
    })
    if (plan === 'reload') go()
    if (plan !== 'defer') waiting = null
    return plan
  }
  function request(kind: 'soft' | 'hard'): ReloadPlan {
    const first = !waiting
    // A refusal outranks a plain update: it must not come back from the old cache.
    waiting = waiting === 'hard' ? 'hard' : kind
    const plan = retry() ?? 'skip'
    if (plan === 'defer' && first) env.offer(go)
    if (plan === 'skip' && kind === 'hard' && !told) {
      told = true
      env.stuck()
    }
    return plan
  }
  return { newBuild: () => request('soft'), stale: () => request('hard'), retry }
}

export type Updater = ReturnType<typeof makeUpdater>

/** Drops every service worker and cache, then reloads: the next load gets the deployed shell. */
export async function hardReload(): Promise<void> {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations()) ?? []
    await Promise.all(regs.map((r) => r.unregister()))
    if (typeof caches !== 'undefined') {
      await Promise.all((await caches.keys()).map((k) => caches.delete(k)))
    }
  } catch {
    // Reload anyway: the guard stops a loop if the old shell comes back.
  }
  window.location.reload()
}

/** The updater wired to the live page: sessionStorage loop guard, open-dialog text check. */
export function liveUpdater(offer: UpdateEnv['offer'], stuck: UpdateEnv['stuck']): Updater {
  return makeUpdater({
    now: Date.now,
    busy: () => isBusy(liveDoc()),
    reload: () => window.location.reload(),
    hardReload: () => void hardReload(),
    offer,
    stuck,
    lastReloadAt: () => {
      const v = Number(sessionStorage.getItem(RELOAD_KEY))
      return v > 0 ? v : null
    },
    markReloaded: (at) => sessionStorage.setItem(RELOAD_KEY, String(at)),
  })
}

/** Wires the checks and the reload to a registration; call once at start-up. */
export function watchForUpdates(
  reg: ServiceWorkerRegistration | undefined,
  updater: Updater,
): void {
  const sw = navigator.serviceWorker
  if (!sw) return
  // The first worker claiming an uncontrolled page is an install, not an update.
  let hadController = !!sw.controller
  sw.addEventListener('controllerchange', () => {
    if (hadController) updater.newBuild()
    hadController = true
  })
  // A deferred update goes in at the next navigation, or when the page is put away.
  window.addEventListener('hashchange', () => updater.retry())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') updater.retry()
  })
  const check = () => {
    if (reg) void reg.update().catch(() => undefined)
  }
  check()
  window.addEventListener('focus', check)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check()
  })
  window.setInterval(check, CHECK_MS)
  window.addEventListener('online', check)
}
