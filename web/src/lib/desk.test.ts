import { describe, expect, it } from 'vitest'
import {
  age,
  agentTree,
  doing,
  doneAsks,
  dot,
  glance,
  linkKind,
  blocks,
  openAsks,
  reference,
  roleLabel,
  safeHref,
  withThreads,
  type Agent,
  type Ask,
  type Thread,
} from './desk'

const NOW = Date.parse('2026-03-10T12:00:00Z')
const ago = (minutes: number) => new Date(NOW - minutes * 6e4).toISOString()

const ask = (id: string, more: Partial<Ask> = {}): Ask => ({
  id,
  topic: `Topic ${id}`,
  question: 'Good?',
  context: '',
  kind: 'approve',
  options: [],
  content: null,
  repo: '',
  priority: 'normal',
  since: ago(10),
  status: 'queued',
  decision: null,
  ...more,
})
const agent = (id: string, kind: Agent['kind'], more: Partial<Agent> = {}): Agent => ({
  id,
  kind,
  who: id,
  role: kind,
  state: 'work',
  doing: '',
  since: ago(1),
  parent: null,
  ...more,
})
const said = (minutes: number) => ({ verdict: 'approve', label: 'Approved', at: ago(minutes) })

describe('desk', () => {
  it('lists what blocks an agent first, then the oldest, and nothing answered', () => {
    const asks = [
      ask('new', { since: ago(1) }),
      ask('old', { since: ago(90) }),
      ask('blocking', { since: ago(2), priority: 'blocking' }),
      ask('answered', { decision: said(1) }),
      ask('settled', { status: 'settled' }),
    ]
    expect(openAsks(asks).map((a) => a.id)).toEqual(['blocking', 'old', 'new'])
  })

  it('keeps a week of answers, older ones that nobody acted on, and finds the rest', () => {
    const old = 9 * 1440
    const asks = [
      ask('old', { decision: said(old), status: 'settled' }),
      ask('open', { decision: said(old) }),
      ask('new', { decision: said(5), status: 'settled' }),
    ]
    const ids = (filter?: string, keep?: string) =>
      doneAsks(asks, NOW, filter, keep).shown.map((a) => a.id)
    expect(ids()).toEqual(['new', 'open'])
    expect(ids('', 'old')).toContain('old')
    expect(ids('topic OLD')).toEqual(['old'])
    expect(doneAsks(asks, NOW)).toMatchObject({ total: 3, week: 1 })
  })

  it('hangs PMs under their lead and workers under the nearest chat, dropping nobody', () => {
    const tree = agentTree([
      agent('lead', 'lead'),
      agent('pm', 'pm', { parent: 'lead' }),
      agent('nested', 'pm', { parent: 'pm' }),
      agent('w1', 'worker', { parent: 'pm' }),
      agent('w2', 'worker', { parent: 'w1' }),
      agent('w3', 'worker', { parent: 'lead' }),
      agent('lost', 'pm', { parent: 'gone' }),
      agent('loop1', 'worker', { parent: 'loop2' }),
      agent('loop2', 'worker', { parent: 'loop1' }),
    ])
    const [lead] = tree.leads
    expect(lead!.pms.map((b) => b.agent.id)).toEqual(['nested', 'pm'])
    expect(lead!.pms[1]!.workers.map((g) => g.id)).toEqual(['w1', 'w2'])
    expect(lead!.workers.map((g) => g.id)).toEqual(['w3'])
    expect(tree.pms.map((b) => b.agent.id)).toEqual(['lost'])
    expect(tree.workers.map((g) => g.id)).toEqual(['loop1', 'loop2'])
  })

  it("shows a thread under its project's main chat, and its question among those for the owner", () => {
    const thread = (id: string, more: Partial<Thread> = {}): Thread => ({
      ...{ id, project: 'App', title: `The ${id}`, state: 'working', doing: 'Testing' },
      ...{ question: '', context: '', url: 'https://claude.ai/code/project/p?thread=t' },
      ...{ since: 1000, heard: 5000, quiet: false },
      ...more,
    })
    const threads = [
      thread('works'),
      thread('asks', { state: 'blocked', question: 'Red?' }),
      thread('shows', { state: 'review', question: 'Look at it' }),
      thread('left', { quiet: true, project: 'Aside' }),
    ]
    const state = withThreads(null, threads)!
    const { leads, pms } = agentTree(state.agents)
    expect(pms).toEqual([])
    const nested = leads.map((l) => [l.agent.who, l.agent.web, l.pms.map((p) => p.agent.state)])
    expect(nested).toEqual([
      ['App', 'https://claude.ai/code/project/p', ['wait', 'wait', 'work']],
      ['Aside', 'https://claude.ai/code/project/p', ['idle']],
    ])
    expect(leads[1]!.pms[0]!.agent.since).toBe('1970-01-01T00:00:05.000Z')
    expect(openAsks(state.asks).map((a) => [a.question, blocks(a), a.project])).toEqual([
      ['Red?', true, 'App'],
      ['Look at it', false, 'App'],
    ])
    expect(glance(state)).toMatchObject({ asks: 2, blocked: true, leads: 2, pms: 4 })
    expect(state.asks[0]!.chat).toEqual({
      web: 'https://claude.ai/code/project/p?thread=t',
      app: 'claude://claude.ai/code/project/p?thread=t',
    })
    expect(withThreads(null, [])).toBeNull()

    // A thread that the owner's computer reports, with its worker.
    const { asks, agents } = {
      asks: [],
      agents: [
        agent('m', 'lead', { level: 'thread', project: 'App', role: 'other', ticket: 'app#1' }),
        agent('w', 'worker', { level: 'worker', project: 'App', role: 'dev', parent: 'm' }),
        agent('v', 'lead', { level: 'worker', project: 'App', role: 'rev', parent: 'w' }),
        agent('own', 'lead', { level: null, project: null, role: 'other' }),
      ],
    }
    const both = agentTree(withThreads({ asks, agents }, [thread('works')])!.agents)
    expect(both.leads.map((l) => l.agent.who === 'App')).toEqual([true, false])
    expect(both.leads.map((l) => roleLabel(l.agent))).toEqual(['lead', 'chat'])
    expect(both.leads[0]!.pms.map((p) => p.workers.length)).toEqual([2, 0])
    expect(both.leads[0]!.pms.map((p) => roleLabel(p.agent))).toEqual(['thread', 'thread'])
  })

  it('never turns a worker red', () => {
    const worker = agent('w', 'worker', { state: 'stuck', role: 'architect' })
    expect(dot(worker)).toEqual({ tone: 'quiet', word: 'worker stuck' })
    expect(roleLabel(worker)).toBeNull()
    const lead = agent('l', 'lead', { state: 'stuck' })
    expect(dot(lead).tone).toBe('stuck')
    expect(glance({ asks: [ask('a')], agents: [worker] })).toMatchObject({
      asks: 1,
      workers: 1,
      leadStuck: false,
      pmStuck: false,
    })
    expect(glance({ asks: [], agents: [worker, lead] }).leadStuck).toBe(true)
  })

  it('writes ages without "ago" and activity in lower case, but not names in capitals', () => {
    expect([0, 4, 125, 4500].map((m) => age(ago(m), NOW))).toEqual(['now', '4m', '2h', '3d'])
    expect(age('', NOW)).toBe('')
    expect(doing(agent('l', 'lead', { doing: 'Reading files' }))).toBe('reading files')
    expect(doing(agent('l', 'lead', { doing: 'CI is running' }))).toBe('CI is running')
    expect(doing(agent('l', 'lead', { doing: 'Reading files', state: 'idle' }))).toBe('')
  })

  it('names what a link opens and opens only addresses', () => {
    const pr = 'https://github.com/someone/app/pull/12'
    expect(linkKind(pr)).toBe('PR')
    expect(linkKind('https://github.com/someone/app/issues/3')).toBe('Ticket')
    expect(linkKind('http://localhost:9000/desk/')).toBe('Prototype')
    expect(linkKind('https://claude.ai/artifact/x')).toBe('Prototype')
    expect(linkKind('https://example.com/artifact/x')).toBe('Link')
    expect(reference(ask('a', { content: { href: pr }, repo: 'other' }))).toBe('app #12')
    expect(reference(ask('a', { repo: 'other' }))).toBe('other')
    expect(safeHref('claude://chat/1')).toBe('claude://chat/1')
    expect(safeHref('javascript:alert(1)')).toBeNull()
  })
})
