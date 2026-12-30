/** The Desk: what the owner's coding agents do and what they need from the owner. Pure parts. */

export type AgentState = 'work' | 'wait' | 'stuck' | 'idle'
/**
 * A lead splits the work: a project's main chat. A PM owns one piece
 * under it: a project's thread, or a chat with that role. A worker does single tasks for them. Any
 * other chat has no level.
 */
export type AgentKind = 'lead' | 'pm' | 'worker' | 'chat'

/** What the levels are called on the page. */
export const LEVELS = {
  lead: { tag: 'lead', tile: 'Leads' },
  thread: { tag: 'thread', tile: 'Threads' },
  worker: { tag: 'worker', tile: 'Workers' },
}

export interface Links {
  /** The chat in the desktop app. */
  app?: string
  /** The chat on the web, for phones. */
  web?: string
}

export interface Agent extends Links {
  id: string
  kind: AgentKind
  who: string
  role: string
  state: AgentState
  doing: string
  since: string
  parent: string | null
  /** The Claude project of a thread, or of its main chat. */
  project?: string | null
  /** Where it stands in its project; null or missing for one outside. */
  level?: 'thread' | 'worker' | null
  /** The ticket it works on, such as "app#12". */
  ticket?: string | null
  /** A project's main chat, of which only the name is known. */
  main?: true
  /** When the owner last pressed Resume. */
  resume?: { at: string }
}

export interface Decision {
  verdict: string
  label?: string
  note?: string
  at: string
}

export interface Option {
  key?: string
  label: string
  outcome?: string
  recommended?: boolean
}

export interface Ask {
  id: string
  topic: string
  question: string
  context: string
  kind: 'approve' | 'choose' | 'do' | 'discuss'
  options: Option[]
  content: { href: string; label?: string } | null
  repo: string
  priority: string
  since: string
  status: string
  decision: Decision | null
  /** The Claude project of a thread that asks. */
  project?: string
  /** Set when a chat waits for an answer typed there: the card only links to it. */
  chat?: Links
}

/** What the owner calls their desk, and its logo as a data address. */
export interface Brand {
  name?: string
  logo?: string
}

export interface DeskState extends Brand {
  asks: Ask[]
  agents: Agent[]
  /** Whether the chats themselves could be read; without it nothing may read as all clear. */
  read?: { state: string; at: string | null } | null
}

/** What a thread of a Claude project reported about itself. Times are in ms. */
export interface Thread {
  id: string
  project: string
  title: string
  state: 'working' | 'blocked' | 'review'
  doing: string
  question: string
  context: string
  url: string
  since: number
  heard: number
  /** It said it works, but that was long ago. */
  quiet: boolean
}

/** A thread's web address, and the same place in the desktop app. */
function threadLinks(url: string): Links {
  const at = /^https:\/\/claude\.ai\/(code\/project\/[\w-]+\?thread=[\w-]+)$/.exec(url)
  return at ? { web: url, app: `claude://claude.ai/${at[1]}` } : { web: url }
}

/** The project part of a thread's address. */
const projectPage = (url: string | undefined): Links => {
  const at = /^https:\/\/claude\.ai\/(code\/project\/[\w-]+)\?/.exec(url ?? '')
  return at ? { web: `https://claude.ai/${at[1]}`, app: `claude://claude.ai/${at[1]}` } : {}
}

/** The kind that the page goes by. Only a project's main chat leads. */
function kindOf(g: Agent): AgentKind {
  if (g.level) return g.level === 'thread' ? 'pm' : 'worker'
  return g.kind === 'lead' ? 'chat' : g.kind
}

/** The state with each project's main chat as the lead of the project's threads. */
export function withProjects(state: DeskState): DeskState {
  const mains = new Map<string, Agent>()
  const agents = state.agents.map((g): Agent => {
    const kind = kindOf(g)
    if (!g.project || g.level !== 'thread') return { ...g, kind }
    const id = `project-${g.project}`
    if (!mains.get(g.project)?.web)
      mains.set(g.project, {
        ...{ id, kind: 'lead', role: 'lead', who: g.project, project: g.project, main: true },
        ...{ state: 'idle', doing: '', since: '', parent: null },
        ...projectPage(g.web),
      })
    return { ...g, kind, parent: id }
  })
  return { ...state, agents: [...mains.values(), ...agents] }
}

/** The state with the threads in it: each is an agent, and a question when it waits. */
export function withThreads(state: DeskState | null, threads: Thread[]): DeskState | null {
  if (!threads.length) return state && withProjects(state)
  const iso = (ms: number) => new Date(ms).toISOString()
  const agents = threads.map((t): Agent => {
    const waits = t.state !== 'working'
    return {
      id: `thread-${t.id}`,
      kind: 'pm',
      level: 'thread',
      who: t.title,
      role: 'pm',
      state: waits ? 'wait' : t.quiet ? 'idle' : 'work',
      doing: waits ? (t.state === 'review' ? 'Ready for your review' : 'Waits on you') : t.doing,
      since: iso(t.quiet ? t.heard : t.since),
      parent: null,
      project: t.project,
      ...threadLinks(t.url),
    }
  })
  const asks = threads
    .filter((t) => t.state !== 'working')
    .map((t): Ask => ({
      id: `thread-${t.id}`,
      topic: t.title,
      question: t.question,
      context: t.context,
      kind: 'discuss',
      options: [],
      content: null,
      repo: '',
      project: t.project,
      priority: t.state === 'blocked' ? 'blocking' : 'normal',
      since: iso(t.since),
      status: 'queued',
      decision: null,
      // The answer is typed in the thread, so the card only links to it.
      chat: threadLinks(t.url),
    }))
  return withProjects({
    ...state,
    asks: [...(state?.asks ?? []), ...asks],
    agents: [...(state?.agents ?? []), ...agents],
  })
}

const DAY = 864e5
/** Done shows this many days; the filter looks further back. */
export const DONE_DAYS = 7

export const answered = (a: Ask): boolean => !!a.decision?.verdict
export const blocks = (a: Ask): boolean => a.priority === 'blocking'

/** What waits for the owner: first what blocks an agent, then the oldest. */
export function openAsks(asks: Ask[]): Ask[] {
  return asks
    .filter((a) => a.status !== 'settled' && !answered(a))
    .sort((x, y) => +blocks(y) - +blocks(x) || x.since.localeCompare(y.since))
}

const at = (a: Ask) => Date.parse(a.decision?.at ?? '') || 0

/** What the owner answered, newest first: this week's and what an agent still has to act on. */
export function doneAsks(asks: Ask[], now: number, filter = '', keep: string | null = null) {
  const all = asks.filter(answered).sort((x, y) => at(y) - at(x))
  const inWeek = (a: Ask) => at(a) >= now - DONE_DAYS * DAY
  const f = filter.trim().toLowerCase()
  const text = (a: Ask) => `${a.topic} ${decisionText(a)} ${a.decision?.note ?? ''}`
  const shown = f
    ? all.filter((a) => text(a).toLowerCase().includes(f))
    : all.filter((a) => a.status !== 'settled' || a.id === keep || inWeek(a))
  return { total: all.length, week: all.filter(inWeek).length, shown }
}

const PAST: Record<string, string> = {
  approve: 'Approved',
  done: 'Did it',
  'send-back': 'Sent back',
  discuss: 'Answer',
}
export const decisionText = ({ decision: d }: Ask): string =>
  d ? d.label || PAST[d.verdict] || d.verdict : ''

/** An age without "ago", since every time on the page is one: now, 4m, 2h, 3d. */
export function age(iso: string | undefined, now: number): string {
  const t = Date.parse(iso ?? '')
  if (isNaN(t)) return ''
  const m = Math.floor(Math.max(0, now - t) / 6e4)
  if (m < 1) return 'now'
  return m >= 1440 ? `${Math.floor(m / 1440)}d` : m >= 60 ? `${Math.floor(m / 60)}h` : `${m}m`
}

export type LinkKind = 'PR' | 'Ticket' | 'Prototype' | 'Link'

/** What a card's link opens. A prototype is a claude.ai artifact or a page on a desk. */
export function linkKind(href: string): LinkKind {
  if (/\/pull\/\d+/.test(href)) return 'PR'
  if (/\/issues\/\d+/.test(href)) return 'Ticket'
  try {
    const { hostname, pathname } = new URL(href)
    const artifact = /^\/(artifact|code\/artifact|public\/artifacts)\//.test(pathname)
    const claude = /^(www\.)?claude\.ai$/.test(hostname)
    if (/^\/desk(\/|$)/.test(pathname) || (claude && artifact)) return 'Prototype'
  } catch {
    /* a relative address is a plain link */
  }
  return 'Link'
}

/** An address the page may open: the desk's data must never smuggle in a script. */
export const safeHref = (href: string | undefined): string | null =>
  href && /^(https?|claude):\/\//i.test(href) ? href : null

/** What a card is about, such as "app #334": from its link, else its repository. */
export function reference(a: Ask): string {
  const m = /github\.com\/[^/]+\/([^/]+)\/(?:pull|issues)\/(\d+)/.exec(a.content?.href ?? '')
  return m ? `${m[1]} #${m[2]}` : a.repo
}

/** A name without the role its label already says. */
export const agentName = (g: Agent): string =>
  g.who.replace(/^(Lead|PM|Developer|Reviewer|Architect|Critic)\s*[-·]\s*/i, '') || g.id

const ROLES: Record<string, string> = {
  developer: 'dev',
  reviewer: 'rev',
  dev: 'dev',
  rev: 'rev',
  help: 'help',
}
/** The row's short label; null for a worker started without a role. */
export const roleLabel = (g: Agent): string | null =>
  g.kind === 'worker'
    ? (ROLES[g.role] ?? null)
    : g.level === 'thread'
      ? LEVELS.thread.tag
      : g.kind === 'lead'
        ? LEVELS.lead.tag
        : g.kind

/** A dot's colour and its word. A stopped worker is grey: it never waits for the owner. */
export function dot(g: Agent): { tone: AgentState | 'quiet'; word: string } {
  if (g.kind === 'worker' && g.state === 'stuck') return { tone: 'quiet', word: 'worker stuck' }
  const words = { work: 'working', wait: 'waits on you', stuck: 'stuck', idle: 'idle' }
  return g.state in words
    ? { tone: g.state, word: words[g.state] }
    : { tone: 'idle', word: words.idle }
}

/** What an agent does, as the second half of its line. */
export function doing(g: Agent): string {
  // The red box above says what happened to a stopped lead.
  // An idle chat's last activity would read as if it still went on.
  if (g.kind === 'worker' || g.state === 'idle' || (g.kind !== 'pm' && g.state === 'stuck'))
    return ''
  const t = g.doing
  const word = t.length > 1 && t[0] !== t[0]!.toLowerCase() && t[1] === t[1]!.toLowerCase()
  return word ? t[0]!.toLowerCase() + t.slice(1) : t
}

export const stopped = (g: Agent): boolean => g.state === 'stuck' && g.kind !== 'worker'

export interface Branch {
  agent: Agent
  /** PMs under a lead, each with its workers. */
  pms: Branch[]
  workers: Agent[]
}

export interface Tree {
  leads: Branch[]
  pms: Branch[]
  workers: Agent[]
}

/**
 * Lead › PM › Worker. Each hangs under the nearest lead (or PM) up its parents; what finds none
 * is listed apart, never dropped.
 */
export function agentTree(agents: Agent[]): Tree {
  const byId = new Map(agents.map((g) => [g.id, g]))
  const sorted = [...agents].sort((x, y) => x.id.localeCompare(y.id))
  const home = (g: Agent, kinds: AgentKind[]): string | null => {
    const seen = new Set([g.id])
    for (let up = byId.get(g.parent ?? ''); up && !seen.has(up.id);) {
      if (kinds.includes(up.kind)) return up.id
      seen.add(up.id)
      up = byId.get(up.parent ?? '')
    }
    return null
  }
  const workersOf = (id: string | null) =>
    sorted.filter((g) => g.kind === 'worker' && home(g, ['lead', 'chat', 'pm']) === id)
  const pmsOf = (id: string | null): Branch[] =>
    sorted
      .filter((g) => g.kind === 'pm' && home(g, ['lead', 'chat']) === id)
      .map((agent) => ({ agent, pms: [], workers: workersOf(agent.id) }))
  const rank = (g: Agent) => (g.main ? 0 : g.kind === 'lead' ? 1 : 2)
  const leads = sorted
    .filter((g) => g.kind === 'lead' || g.kind === 'chat')
    .sort((x, y) => rank(x) - rank(y))
    .map((agent) => ({ agent, pms: pmsOf(agent.id), workers: workersOf(agent.id) }))
  return { leads, pms: pmsOf(null), workers: workersOf(null) }
}

export interface Glance {
  asks: number
  /** An agent has stopped until the owner answers. */
  blocked: boolean
  leads: number
  pms: number
  workers: number
  leadStuck: boolean
  pmStuck: boolean
}

export function glance({ asks, agents }: DeskState): Glance {
  const of = (kind: AgentKind) => agents.filter((g) => g.kind === kind)
  const open = openAsks(asks)
  return {
    asks: open.length,
    blocked: open.some(blocks),
    leads: of('lead').length,
    pms: of('pm').length,
    workers: of('worker').length,
    leadStuck: [...of('lead'), ...of('chat')].some(stopped),
    pmStuck: of('pm').some(stopped),
  }
}
