import {
  answered,
  withThreads,
  type Agent,
  type Ask,
  type Brand,
  type Decision,
  type DeskState,
  type Thread,
} from '../lib/desk'
import { readStored, writeStored } from '../lib/persist'
import { personHeaders, scopedKey } from '../lib/person'

/**
 * The Desk's data. Unlike everything else in Block it is not kept on the device: it is live or
 * it is old, and the page says which. Presses go through the server to the owner's computer.
 */

/** Between two questions while the page is open, and while it is not. */
const OPEN_MS = 2000
const GLANCE_MS = 30_000
/** How long a press can be undone before it is sent. */
export const UNDO_MS = 5000
/** How long a saved press hides its card while the state that shows it is on its way. */
const SETTLE_MS = 8000
const ANSWER_MS = 12_000

/** Why a press was refused, by the server's word for it. */
const REASONS: Record<string, string> = {
  'bad press': "Not saved: this button is broken. Pressing again won't help.",
  'no open ask': 'Not saved: this question is already closed.',
  'asked again': 'This question changed after you pressed. Read it again, then press.',
  'no such agent': 'Not resumed: this chat is gone.',
  away: 'Not saved: your computer does not answer. Nothing was sent.',
  'signed-out': 'Not saved: you are signed out.',
  person: 'Not saved: Block does not know who is using it. Reload the page.',
}
const UNSURE = 'Your computer did not confirm this. Press again.'
const reason = (error: string) => REASONS[error] ?? UNSURE
const NOT_OPENED = 'Not opened: your computer does not answer.'

/** Why Block itself refused a request, which says nothing about the owner's computer. */
export type Refused = 'signed-out' | 'person'
async function refusedBy(res: Response): Promise<Refused | null> {
  if (res.status === 401) return 'signed-out'
  if (res.status !== 409) return null
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown } | null
  return body?.error === 'person' ? 'person' : null
}
const MOVED = ['asked again', 'no open ask']

interface Pressed {
  decision: Decision
  label: string
  since: string
  topic: string
  phase: 'hold' | 'sending' | 'sent'
  /** When the card may come back although no state showed the answer. */
  until: number
}

export interface DeskView {
  /** Whether this server has a desk; it decides if the app shows the page at all. */
  on: boolean
  /** Kept on the device, so the navigation shows it from the first moment. */
  brand: Brand
  state: DeskState | null
  /** The state is old: the owner's computer or this server does not answer. */
  stale: boolean
  /** When the state was true, in this device's time. */
  at: number | null
  /** Why the server does not answer this device; null while it does. */
  refused: Refused | null
  /** The press that can still be undone. */
  held: { id: string; topic: string; label: string } | null
  /** Why a press was not saved, by ask or agent. */
  failed: Record<string, string>
  /** What the owner wrote on a press that was not saved. */
  returned: Record<string, Decision>
  /** Presses whose question is gone, until the owner has seen it. */
  lost: { id: string; topic: string; text: string }[]
  resuming: string[]
}

interface Env {
  fetch: typeof fetch
  now: () => number
}

const ON_KEY = 'block.desk.on'
const BRAND_KEY = 'block.desk.brand'
/** In the tab's session storage, which outlives a switch of person. */
const SENT_KEY = scopedKey('block.desk.sent')

export function createDesk(env: Env = { fetch: (...a) => fetch(...a), now: () => Date.now() }) {
  let raw: DeskState | null = null
  let threads: Thread[] = []
  let pressed: Record<string, Pressed> = {}
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const resumed = new Map<string, string>()
  let view: DeskView = {
    on: readStored(ON_KEY, false),
    brand: readStored<Brand>(BRAND_KEY, {}),
    state: null,
    stale: false,
    at: null,
    refused: null,
    held: null,
    failed: {},
    returned: {},
    lost: [],
    resuming: [],
  }
  const listeners = new Set<() => void>()

  /** The state with the presses it does not show yet laid over it. */
  function emit(patch: Partial<DeskView> = {}) {
    const over = (a: Ask) => (pressed[a.id] ? { ...a, decision: pressed[a.id]!.decision } : a)
    const all = withThreads(raw, threads)
    const held = Object.entries(pressed).find(([, p]) => p.phase === 'hold')
    view = {
      ...view,
      ...patch,
      state: all && { ...all, asks: all.asks.map(over) },
      held: held ? { id: held[0], topic: held[1].topic, label: held[1].decision.label! } : null,
      resuming: [...resumed.keys()],
    }
    listeners.forEach((l) => l())
  }

  const without = <T>(o: Record<string, T>, id: string): Record<string, T> =>
    Object.fromEntries(Object.entries(o).filter(([k]) => k !== id))

  /** Says why a press was not saved: on its card, or apart when the question is gone. */
  function refuse(id: string, p: Pressed, error: string) {
    pressed = without(pressed, id)
    const ask = raw?.asks.find((a) => a.id === id)
    if (!ask || answered(ask) || ask.status === 'settled') {
      const gone = MOVED.includes(error) || (!ask && error !== 'signed-out')
      const text = reason(gone ? 'no open ask' : error)
      emit({ lost: [...view.lost.filter((l) => l.id !== id), { id, topic: p.topic, text }] })
      return
    }
    emit({
      failed: { ...view.failed, [id]: reason(error) },
      returned: { ...view.returned, [id]: p.decision },
    })
  }

  /** Drops what the new state answers for. */
  function settle() {
    for (const [id, p] of Object.entries(pressed)) {
      if (p.phase !== 'sent') continue
      const ask = raw?.asks.find((a) => a.id === id)
      if (!ask || answered(ask) || ask.since !== p.since) pressed = without(pressed, id)
      else if (!view.stale && env.now() > p.until) refuse(id, p, 'unknown')
    }
    for (const [id, since] of resumed) {
      const agent = raw?.agents.find((g) => g.id === id)
      if (!agent || agent.since !== since || agent.resume) resumed.delete(id)
    }
  }

  /** The server said it has no desk, which only a restart changes. */
  let none = false
  /** Nobody is signed in: asking again on a timer would only be refused again. */
  let signedOut = false
  /** The session ended: what the Desk showed goes, and the page says why. */
  function forget() {
    signedOut = true
    raw = null
    threads = []
    resumed.clear()
    emit({ refused: 'signed-out', stale: true, at: null, failed: {}, returned: {} })
  }
  let flight: Promise<void> | null = null
  let watchers = 0

  async function read() {
    try {
      const url = `/api/desk${watchers ? '?watch=true' : ''}`
      const res = await env.fetch(url, {
        headers: personHeaders(),
        signal: AbortSignal.timeout(ANSWER_MS),
      })
      const refused = await refusedBy(res)
      if (refused === 'signed-out') return forget()
      signedOut = false
      view = { ...view, refused }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const got = (await res.json()) as {
        on: boolean
        stale?: boolean
        age_ms?: number | null
        state?: DeskState | null
        threads?: Thread[]
      }
      if (got.on !== view.on) writeStored(ON_KEY, got.on)
      none = !got.on
      // A server that just started has nothing yet: what is shown stays, marked as old.
      if (got.state || !got.on) raw = got.state ?? null
      threads = got.threads ?? []
      const { name, logo } = got.state ?? view.brand
      if (name !== view.brand.name || logo !== view.brand.logo) {
        view = { ...view, brand: { name, logo } }
        writeStored(BRAND_KEY, view.brand)
      }
      const at = got.state && got.age_ms != null ? env.now() - got.age_ms : view.at
      view = { ...view, stale: got.stale ?? false, at }
      settle()
      emit({ on: got.on })
    } catch {
      emit({ stale: true })
    }
  }
  /** One question at a time; a call during one shares its answer. */
  const poll = () => (flight ??= read().finally(() => (flight = null)))
  async function fresh() {
    await flight
    await poll()
  }

  /** Sends a press; null once it is saved, else the server's word for why not. */
  async function send(body: object): Promise<string | null> {
    try {
      const res = await env.fetch('/api/desk/press', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...personHeaders() },
        body: JSON.stringify(body),
        keepalive: true,
        signal: AbortSignal.timeout(ANSWER_MS),
      })
      if (res.ok) return null
      const refused = await refusedBy(res)
      if (refused === 'signed-out') forget()
      if (refused) return refused
      const { error } = (await res.json().catch(() => ({}))) as { error?: string }
      return error ?? 'unknown'
    } catch {
      return 'unknown'
    }
  }

  async function release(id: string) {
    const p = pressed[id]
    if (p?.phase !== 'hold') return
    clearTimeout(timers.get(id))
    p.phase = 'sending'
    emit()
    const { verdict, note = '' } = p.decision
    const error = await send({ id, verdict, label: p.label, note, since: p.since })
    if (pressed[id] !== p) return
    if (error) {
      // The question moved on: read it first, so the message lands on what is there now.
      if (MOVED.includes(error)) await fresh()
      refuse(id, p, error)
      return
    }
    p.phase = 'sent'
    p.until = env.now() + SETTLE_MS
    p.decision = { ...p.decision, label: p.label }
    emit()
    await fresh()
  }
  const releaseAll = () => Object.keys(pressed).forEach((id) => void release(id))

  /** Answers an ask. All but a written answer wait `UNDO_MS`, and only one waits at a time. */
  function press(ask: Ask, verdict: string, label: string, note = '') {
    releaseAll()
    // Until it is sent, a send back says what was pressed and not that it is done.
    const shown = verdict === 'send-back' ? 'Send back' : label
    const decision = { verdict, label: shown, note, at: new Date(env.now()).toISOString() }
    const { id, since, topic } = ask
    pressed = { ...pressed, [id]: { decision, label, since, topic, phase: 'hold', until: 0 } }
    emit({ failed: without(view.failed, id), returned: without(view.returned, id) })
    if (verdict === 'discuss') void release(id)
    else
      timers.set(
        id,
        setTimeout(() => void release(id), UNDO_MS),
      )
  }

  function undo() {
    const id = view.held?.id
    if (!id) return
    clearTimeout(timers.get(id))
    const { decision } = pressed[id]!
    pressed = without(pressed, id)
    emit({ returned: { ...view.returned, [id]: decision } })
  }

  async function resume(agent: Agent) {
    resumed.set(agent.id, agent.since)
    emit({ failed: without(view.failed, agent.id) })
    const error = await send({ id: agent.id, verdict: 'resume', label: 'Resume' })
    if (error) {
      resumed.delete(agent.id)
      const text = reason(error).replace('Not saved', 'Not resumed')
      emit({ failed: { ...view.failed, [agent.id]: text } })
    } else await fresh()
  }

  /** Has the owner's computer open a chat in its Claude app. */
  async function openChat(id: string, href: string, topic: string) {
    const error = await send({ id, verdict: 'open', href })
    const others = view.lost.filter((l) => l.id !== id)
    const refused = error === 'signed-out' || error === 'person'
    const text = refused ? reason(error).replace('Not saved', 'Not opened') : NOT_OPENED
    emit({ lost: error ? [...others, { id, topic, text }] : others })
  }

  /** Asks from now on, often while a page watches; the result stops it. */
  function start(): () => void {
    let timer: ReturnType<typeof setTimeout>
    let going = true
    const again = () => {
      if (!going) return
      clearTimeout(timer)
      timer = setTimeout(tick, watchers ? OPEN_MS : GLANCE_MS)
    }
    const tick = async () => {
      if (document.visibilityState === 'visible' && !none && !signedOut) await poll()
      again()
    }
    const onVisible = () => {
      signedOut = false
      if (document.visibilityState === 'visible') void tick()
      else releaseAll()
    }
    // A press on its way when the page goes is remembered, or its card would flash up again.
    const onLeave = () => {
      releaseAll()
      if (!Object.keys(pressed).length) return
      try {
        sessionStorage.setItem(SENT_KEY, JSON.stringify({ at: env.now(), pressed }))
      } catch {
        /* private mode */
      }
    }
    try {
      const kept = JSON.parse(sessionStorage.getItem(SENT_KEY) ?? 'null') as {
        at: number
        pressed: Record<string, Pressed>
      } | null
      sessionStorage.removeItem(SENT_KEY)
      const until = (kept?.at ?? 0) + SETTLE_MS
      if (kept && until > env.now())
        for (const [id, p] of Object.entries(kept.pressed))
          pressed[id] = { ...p, phase: 'sent', until }
    } catch {
      /* nothing usable is stored */
    }
    wake = () => void tick()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pagehide', onLeave)
    void tick()
    return () => {
      going = false
      clearTimeout(timer)
      wake = () => {}
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pagehide', onLeave)
    }
  }
  let wake = () => {}

  return {
    start,
    /** The Desk page is open until the result is called. */
    watch() {
      watchers++
      void fresh().then(() => wake())
      return () => {
        watchers--
      }
    },
    poll: fresh,
    press,
    undo,
    resume,
    openChat,
    seen: () => emit({ lost: view.lost.slice(1) }),
    subscribe(l: () => void) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    view: () => view,
  }
}

export const desk = createDesk()
