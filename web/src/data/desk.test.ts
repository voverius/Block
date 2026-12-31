import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ask, DeskState } from '../lib/desk'
import { createDesk, UNDO_MS } from './desk'

const question = (more: Partial<Ask> = {}): Ask => ({
  id: 'D-1',
  topic: 'Colour',
  question: 'Blue?',
  context: '',
  kind: 'approve',
  options: [],
  content: null,
  repo: '',
  priority: 'normal',
  since: '2026-03-10T10:00:00Z',
  status: 'queued',
  decision: null,
  ...more,
})

/** A server with one state, whose answer to a press the test decides. */
function server(asks: Ask[]) {
  const s = {
    state: { asks, agents: [] } as DeskState | null,
    stale: false,
    on: true,
    down: false,
    refuse: null as string | null,
    presses: [] as Record<string, unknown>[],
  }
  const answer = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }))
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    if (s.down) return Promise.reject(new TypeError('offline'))
    if (url === '/api/desk/press') {
      s.presses.push(JSON.parse(init!.body as string) as Record<string, unknown>)
      return s.refuse ? answer(409, { error: s.refuse }) : answer(200, { ok: true })
    }
    return answer(
      200,
      s.on ? { on: true, stale: s.stale, age_ms: 500, state: s.state } : { on: false },
    )
  })
  return Object.assign(s, {
    desk: createDesk({ fetch: fetch as unknown as typeof globalThis.fetch, now: () => Date.now() }),
  })
}

const decided = { verdict: 'approve', label: 'Approved', at: '2026-03-10T10:01:00Z' }

describe('the desk store', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('hides a press at once, sends it after the time to undo, and not before', async () => {
    const s = server([question()])
    await s.desk.poll()
    s.desk.press(question(), 'approve', 'Approved')
    expect(s.desk.view().state!.asks[0]!.decision!.label).toBe('Approved')
    expect(s.desk.view().held).toMatchObject({ topic: 'Colour', label: 'Approved' })
    await vi.advanceTimersByTimeAsync(UNDO_MS - 1)
    expect(s.presses).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(s.presses).toEqual([
      { id: 'D-1', verdict: 'approve', label: 'Approved', note: '', since: question().since },
    ])
    // The state still lacks the answer: the card must not flash up again.
    expect(s.desk.view().state!.asks[0]!.decision!.verdict).toBe('approve')
    s.state = { asks: [question({ decision: decided })], agents: [] }
    await s.desk.poll()
    expect(s.desk.view().state!.asks[0]!.decision).toEqual(decided)
    expect(s.desk.view().failed).toEqual({})
  })

  it('takes a press back with its words, and nothing is ever sent', async () => {
    const s = server([question()])
    await s.desk.poll()
    s.desk.press(question(), 'send-back', 'Sent back', 'Too dark')
    expect(s.desk.view().held!.label).toBe('Send back')
    s.desk.undo()
    await vi.advanceTimersByTimeAsync(UNDO_MS * 2)
    expect(s.presses).toEqual([])
    expect(s.desk.view().state!.asks[0]!.decision).toBeNull()
    expect(s.desk.view().returned['D-1']!.note).toBe('Too dark')
  })

  it('sends the press that waits when another follows, and a written answer at once', async () => {
    const two = question({ id: 'D-2', kind: 'discuss' })
    const s = server([question(), two])
    await s.desk.poll()
    s.desk.press(question(), 'approve', 'Approved')
    s.desk.press(two, 'discuss', 'Answer', 'Because')
    await vi.advanceTimersByTimeAsync(0)
    expect(s.presses.map((p) => p.id)).toEqual(['D-1', 'D-2'])
  })

  it('brings the card back with the reason and the words when nothing was saved', async () => {
    const s = server([question({ kind: 'discuss' })])
    await s.desk.poll()
    s.refuse = 'away'
    s.desk.press(question(), 'discuss', 'Answer', 'Because')
    await vi.advanceTimersByTimeAsync(0)
    const view = s.desk.view()
    expect(view.state!.asks[0]!.decision).toBeNull()
    expect(view.failed['D-1']).toMatch(/does not answer/)
    expect(view.returned['D-1']!.note).toBe('Because')
  })

  it('says it apart when the question was closed meanwhile', async () => {
    const s = server([question()])
    await s.desk.poll()
    s.refuse = 'no open ask'
    s.desk.press(question(), 'approve', 'Approved')
    s.state = { asks: [], agents: [] }
    await vi.advanceTimersByTimeAsync(UNDO_MS)
    expect(s.desk.view().lost).toMatchObject([{ topic: 'Colour' }])
    s.desk.seen()
    expect(s.desk.view().lost).toEqual([])
  })

  it('gives the card back when a press never shows up in the state', async () => {
    const s = server([question()])
    await s.desk.poll()
    s.desk.press(question(), 'approve', 'Approved')
    await vi.advanceTimersByTimeAsync(UNDO_MS + 9000)
    await s.desk.poll()
    expect(s.desk.view().state!.asks[0]!.decision).toBeNull()
    expect(s.desk.view().failed['D-1']).toMatch(/did not confirm/)
  })

  it('keeps the last state and calls it old when the server or the computer is away', async () => {
    const s = server([question()])
    await s.desk.poll()
    const at = s.desk.view().at
    expect(at).toBe(Date.now() - 500)
    await vi.advanceTimersByTimeAsync(60_000)
    s.down = true
    await s.desk.poll()
    expect(s.desk.view()).toMatchObject({ stale: true, at })
    expect(s.desk.view().state!.asks).toHaveLength(1)
    // A restarted server has nothing yet.
    Object.assign(s, { down: false, stale: true, state: null })
    await s.desk.poll()
    expect(s.desk.view()).toMatchObject({ stale: true, at })
    expect(s.desk.view().state!.asks).toHaveLength(1)
  })

  it('is off where the server has none', async () => {
    const s = server([])
    s.on = false
    await s.desk.poll()
    expect(s.desk.view()).toMatchObject({ on: false, state: null })
  })
})

describe('the desk of a person', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  /** The store as a page of `person` loads it, in a tab whose session storage is `tab`. */
  async function page(person: object, tab: Map<string, string>) {
    const area = (map: Map<string, string>) => ({
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    })
    vi.stubGlobal('localStorage', area(new Map([['block.person', JSON.stringify(person)]])))
    vi.stubGlobal('sessionStorage', area(tab))
    const on = new Map<string, () => void>()
    const target = {
      addEventListener: (name: string, f: () => void) => on.set(name, f),
      removeEventListener: () => undefined,
    }
    vi.stubGlobal('window', target)
    vi.stubGlobal('document', { ...target, visibilityState: 'visible' })
    vi.resetModules()
    const sent: (HeadersInit | undefined)[] = []
    const server = { status: 200, error: '' }
    const fetch = (async (_: string, init?: RequestInit) => {
      sent.push(init?.headers)
      const state = { asks: [question()], agents: [] }
      const body = JSON.stringify({ on: true, stale: false, age_ms: 1, state })
      const refusal = JSON.stringify({ error: server.error })
      return new Response(server.error ? refusal : body, { status: server.status })
    }) as unknown as typeof globalThis.fetch
    const desk = (await import('./desk')).createDesk({ fetch, now: () => Date.now() })
    const [leave, show] = [() => on.get('pagehide')!(), () => on.get('visibilitychange')!()]
    return { desk, sent, server, leave, show }
  }

  it('names who asks and who presses', async () => {
    const { desk, sent } = await page({ id: 'alex', name: 'Alex', owner: true }, new Map())
    await desk.poll()
    desk.press(question(), 'discuss', 'Discuss', 'Why?')
    await vi.waitFor(() => expect(sent.length).toBeGreaterThan(1))
    for (const headers of sent) expect(headers).toMatchObject({ 'X-Block-Person': 'alex' })
  })

  it('asks no more by itself once signed out, until the page is shown again', async () => {
    const { desk, sent, server, show } = await page(
      { id: 'alex', name: 'Alex', owner: true },
      new Map(),
    )
    vi.useFakeTimers()
    server.status = 401
    const stop = desk.start()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(sent).toHaveLength(1)
    server.status = 200
    show()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(sent.length).toBeGreaterThan(3)
    stop()
    vi.useRealTimers()
  })

  it('forgets the questions once the session has ended, and says so', async () => {
    const { desk, server } = await page({ id: 'alex', name: 'Alex', owner: true }, new Map())
    await desk.poll()
    expect(desk.view().state!.asks).toHaveLength(1)
    server.status = 401
    await desk.poll()
    expect(desk.view()).toMatchObject({ state: null, at: null, refused: 'signed-out' })
    server.status = 200
    await desk.poll()
    expect(desk.view().refused).toBeNull()
    expect(desk.view().state!.asks).toHaveLength(1)
  })

  it('says who is missing when a press is refused, and never blames the computer', async () => {
    const { desk, server } = await page({ id: 'alex', name: 'Alex', owner: true }, new Map())
    await desk.poll()
    server.status = 409
    server.error = 'person'
    desk.press(question(), 'discuss', 'Discuss', 'Why?')
    await vi.waitFor(() => expect(desk.view().failed['D-1']).toMatch(/who is using it/))
    expect(desk.view().returned['D-1']!.note).toBe('Why?')
    await desk.poll()
    expect(desk.view().refused).toBe('person')

    server.status = 401
    server.error = 'sign in required'
    desk.press(question(), 'discuss', 'Discuss', 'Why?')
    await vi.waitFor(() => expect(desk.view().lost).toHaveLength(1))
    expect(desk.view().lost[0]!.text).toBe('Not saved: you are signed out.')
    expect(desk.view()).toMatchObject({ state: null, refused: 'signed-out', returned: {} })
    await desk.openChat('D-2', 'https://claude.ai/code/x', 'Seeds')
    expect(desk.view().lost.at(-1)!.text).toBe('Not opened: you are signed out.')
  })

  it('keeps a press on its way for its person only', async () => {
    const tab = new Map<string, string>()
    const alex = await page({ id: 'alex', name: 'Alex', owner: true }, tab)
    const stop = alex.desk.start()
    await alex.desk.poll()
    alex.desk.press(question(), 'approve', 'Approved')
    alex.leave()
    stop()
    const sam = await page({ id: 'sam', name: 'Sam', owner: false }, tab)
    sam.desk.start()()
    await sam.desk.poll()
    expect(sam.desk.view().state!.asks[0]!.decision).toBeNull()
    const again = await page({ id: 'alex', name: 'Alex', owner: true }, tab)
    again.desk.start()()
    await again.desk.poll()
    expect(again.desk.view().state!.asks[0]!.decision!.verdict).toBe('approve')
  })
})
