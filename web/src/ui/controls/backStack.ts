/** The slice of `window` the back stack drives; tests pass a fake. */
export interface BackEnv {
  history: {
    state: unknown
    pushState(state: unknown, title: string, url: string): void
    back(): void
  }
  location: { href: string }
  addEventListener(type: 'popstate', fn: () => void): void
  removeEventListener(type: 'popstate', fn: () => void): void
}

const KEY = 'blockLayer'

/**
 * Android Back (and the browser Back button) for sheets and dialogs: each open layer owns one
 * history entry at the same address, so Back closes the newest layer instead of leaving the
 * page. The entry counts in the router's task depth (`lib/route.ts`), so closing a task while
 * a layer is open still steps back over everything.
 */
export function createBackStack(env: BackEnv, now: () => number = Date.now) {
  interface Entry {
    id: number
    onBack: () => boolean | void
  }
  const open: Entry[] = []
  // Ids grow from the load time, so entries left by an earlier page load always rank below.
  let seq = now()
  let skip = 0
  const levelOf = (state: unknown) => {
    const v = (state as Record<string, unknown> | null)?.[KEY]
    return typeof v === 'number' ? v : 0
  }
  const write = (id: number) => {
    const st = (env.history.state ?? {}) as Record<string, unknown>
    const next: Record<string, unknown> = { ...st, [KEY]: id }
    if (st.task === true) next.depth = (typeof st.depth === 'number' ? st.depth : 1) + 1
    env.history.pushState(next, '', env.location.href)
  }
  const onPop = () => {
    if (skip > 0) {
      skip--
      if (!open.length && skip === 0) env.removeEventListener('popstate', onPop)
      return
    }
    // Back from a route pushed above a layer lands on the layer's own entry: nothing to close.
    const level = levelOf(env.history.state)
    while (open.length && open[open.length - 1]!.id > level) {
      const top = open[open.length - 1]!
      if (top.onBack() === false) {
        write(top.id)
        return
      }
      open.pop()
    }
    if (!open.length) env.removeEventListener('popstate', onPop)
  }
  return {
    /**
     * Registers an open layer. `onBack` closes it; returning false keeps it open (a dialog
     * asking about unsaved changes). Call the returned release when the layer closes otherwise.
     */
    push(onBack: () => boolean | void): () => void {
      if (!open.length) env.addEventListener('popstate', onPop)
      const id = ++seq
      open.push({ id, onBack })
      write(id)
      return () => {
        const i = open.findIndex((e) => e.id === id)
        if (i < 0) return
        open.splice(i, 1)
        if (levelOf(env.history.state) === id) {
          skip++
          env.history.back()
        }
        if (!open.length && skip === 0) env.removeEventListener('popstate', onPop)
      }
    },
  }
}

export const backStack =
  typeof window === 'undefined'
    ? (undefined as never)
    : createBackStack(window as unknown as BackEnv)
