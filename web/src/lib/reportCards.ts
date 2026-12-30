import { isOwner } from './person'
import { entryTrackedMs, NO_TASK_ID, type Range } from './report'
import { formatDuration } from './format'
import { LAST_30, PRESETS, dayKey, type DateSpec, type Preset, type Unit } from './reportRange'
import { dayText, type DateFormat } from './settings'
import { uuidv5 } from './uuid5'
import type { Container, Item, ReportCard, TimeEntry } from './types'

export type Level = 'space' | 'folder' | 'list' | 'task' | 'none'
const LEVELS: Level[] = ['space', 'folder', 'list', 'task', 'none']

/** What a dashboard card stores as the JSON `config` of a `report_cards` row. */
export interface CardConfig {
  /** The first level tells the card's kind: space = Overall, anything else = By Project. */
  levels: [Level, Level]
  date: DateSpec
}

/** Overall groups by space (Space › Folder › List › Task), By Project by list (List › Task). */
export type CardKind = 'overall' | 'project'
export const cardKind = (c: CardConfig): CardKind =>
  c.levels[0] === 'space' ? 'overall' : 'project'
export const KIND_LABEL: Record<CardKind, string> = { overall: 'Overall', project: 'By Project' }
export const levelsOf = (k: CardKind): [Level, Level] =>
  k === 'overall' ? ['space', 'task'] : ['list', 'task']

const PRESET_IDS = PRESETS.map((p) => p.preset)
const DAY = /^\d{4}-\d{2}-\d{2}$/

function parseDate(v: unknown): DateSpec {
  const d = (v ?? {}) as Record<string, unknown>
  if (d.kind === 'preset' && PRESET_IDS.includes(d.preset as Preset)) {
    return { kind: 'preset', preset: d.preset as Preset }
  }
  if (
    d.kind === 'rolling' &&
    typeof d.n === 'number' &&
    d.n >= 0 &&
    ['day', 'week', 'month'].includes(d.unit as string)
  ) {
    return { kind: 'rolling', n: Math.floor(d.n), unit: d.unit as Unit }
  }
  if (
    d.kind === 'range' &&
    typeof d.from === 'string' &&
    typeof d.to === 'string' &&
    DAY.test(d.from) &&
    DAY.test(d.to) &&
    !Number.isNaN(Date.parse(d.from)) &&
    !Number.isNaN(Date.parse(d.to))
  ) {
    return { kind: 'range', from: d.from, to: d.to }
  }
  return { kind: 'preset', preset: 'month' }
}

/** A stored config made safe: unknown or broken fields fall back to the defaults. */
export function parseConfig(raw: unknown): CardConfig {
  const c = (raw ?? {}) as Record<string, unknown>
  const lv = Array.isArray(c.levels) ? c.levels : []
  const l1: Level = LEVELS.includes(lv[0] as Level) && lv[0] !== 'none' ? lv[0] : 'list'
  return { levels: [l1, 'task'], date: parseDate(c.date) }
}

export const cardConfigOf = (c: ReportCard): CardConfig => parseConfig(c.config)

// --- periods ------------------------------------------------------------------------------------

const TITLES: Record<Preset, string> = {
  month: 'This Month',
  week: 'This Week',
  lastMonth: 'Last Month',
  lastWeek: 'Last Week',
  year: 'This Year',
  lastYear: 'Last Year',
  today: 'Today',
  yesterday: 'Yesterday',
}
/** Period order of the dashboard: these presets first, then years, then custom ranges. */
const PRESET_ORDER: Preset[] = [
  'month',
  'week',
  'lastMonth',
  'lastWeek',
  'year',
  'lastYear',
  'today',
  'yesterday',
]

/** A range that covers one calendar year exactly, as its year. */
export function wholeYear(spec: DateSpec): number | null {
  if (spec.kind !== 'range') return null
  const y = spec.from.slice(0, 4)
  return spec.from === `${y}-01-01` && spec.to === `${y}-12-31` ? Number(y) : null
}

/** A year as a period: 1 January to 31 December. */
export const yearSpec = (y: number): DateSpec => ({
  kind: 'range',
  from: `${y}-01-01`,
  to: `${y}-12-31`,
})

/** Identity of a period: the two cards of a pair share it. */
export function periodKey(spec: DateSpec): string {
  if (spec.kind === 'preset') return `p:${spec.preset}`
  if (spec.kind === 'rolling') return `r:${spec.n}:${spec.unit}`
  return `d:${spec.from}:${spec.to}`
}

/** "This Month", "2026", "05/03/2026 – 01/04/2026" (dates in the Settings format). */
export function periodTitle(spec: DateSpec, format: DateFormat): string {
  if (spec.kind === 'preset') return TITLES[spec.preset]
  if (spec.kind === 'rolling') {
    return `Last ${spec.n} ${spec.unit}${spec.n === 1 ? '' : 's'}`
  }
  const y = wholeYear(spec)
  return y !== null ? String(y) : `${dayText(spec.from, format)} – ${dayText(spec.to, format)}`
}

/** Dashboard order: the presets in `PRESET_ORDER`, then years and then ranges, newest first. */
function byRank(a: DateSpec, b: DateSpec): number {
  const group = (s: DateSpec) =>
    s.kind === 'preset' ? PRESET_ORDER.indexOf(s.preset) : wholeYear(s) !== null ? 100 : 200
  const from = (s: DateSpec) => (s.kind === 'range' ? s.from : '')
  return (
    group(a) - group(b) ||
    from(b).localeCompare(from(a)) ||
    periodKey(a).localeCompare(periodKey(b))
  )
}

export interface Pair {
  key: string
  spec: DateSpec
  title: string
  /** The live cards of the period, Overall first (one of each kind at most). */
  cards: ReportCard[]
}

/** Live cards grouped into period pairs, in dashboard order. */
export function pairsOf(cards: ReportCard[], format: DateFormat = 'iso'): Pair[] {
  const pairs = new Map<string, Pair>()
  const sorted = cards
    .filter((c) => c.deleted_at === null)
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
  for (const c of sorted) {
    const config = cardConfigOf(c)
    const key = periodKey(config.date)
    const p = pairs.get(key) ?? { key, spec: config.date, title: '', cards: [] }
    if (!p.cards.some((x) => cardKind(cardConfigOf(x)) === cardKind(config))) p.cards.push(c)
    pairs.set(key, p)
  }
  const kindOrder = (c: ReportCard) => (cardKind(cardConfigOf(c)) === 'overall' ? 0 : 1)
  return [...pairs.values()]
    .map((p) => ({
      ...p,
      title: periodTitle(p.spec, format),
      cards: p.cards.sort((a, b) => kindOrder(a) - kindOrder(b)),
    }))
    .sort((a, b) => byRank(a.spec, b.spec))
}

/** The first year the dashboard lists on its own, even before any card of it is stored. */
export const FIRST_YEAR = 2026

/** One dashboard section: a period with its Overall and By Project cards. */
export interface Section extends Pair {
  /** The calendar year of `now`: always present, never stored, never removable. */
  current: boolean
  /** The whole year it stands for; null for presets and custom ranges. */
  year: number | null
  /** The stored periods merged into it (their `periodKey`s); empty if no card is stored. */
  keys: string[]
}

/** The calendar year of `now` in the Settings time zone. */
export const currentYear = (now: number, tz: string): number => Number(dayKey(now, tz).slice(0, 4))

/** The year a period stands for, given the current one: This Year and Last Year included. */
function yearOfSpec(spec: DateSpec, cy: number): number | null {
  if (spec.kind === 'preset') {
    return spec.preset === 'year' ? cy : spec.preset === 'lastYear' ? cy - 1 : null
  }
  return wholeYear(spec)
}

const TOP: Preset[] = ['month', 'week', 'lastMonth', 'lastWeek']

/**
 * The dashboard: one section per period. This Month, This Week, Last Month and Last Week, then
 * the current year (computed from `now`, so it rolls over by itself), earlier years newest first
 * and the remaining periods. Years merge (This Year, Last Year, a stored range); a year from
 * 2026 on appears without stored cards unless the owner removed it (its cards are all deleted).
 * `all` holds deleted cards too, which is how a removal is remembered.
 */
export function sectionsOf(
  all: ReportCard[],
  now: number,
  tz: string,
  format: DateFormat = 'iso',
): Section[] {
  const cy = currentYear(now, tz)
  const pairs = pairsOf(
    all.filter((c) => c.deleted_at === null),
    format,
  )
  const kindOf = (c: ReportCard) => cardKind(cardConfigOf(c))
  const removed = new Set<number>()
  for (const c of all) {
    const y = c.deleted_at === null ? null : wholeYear(cardConfigOf(c).date)
    if (y !== null) removed.add(y)
  }
  const byYear = new Map<number, Pair[]>()
  const rest: Pair[] = []
  for (const p of pairs) {
    const y = yearOfSpec(p.spec, cy)
    if (y === null) rest.push(p)
    else if (y <= cy) byYear.set(y, [...(byYear.get(y) ?? []), p])
  }
  for (let y = FIRST_YEAR; y <= cy; y++) if (!byYear.has(y) && !removed.has(y)) byYear.set(y, [])
  if (!byYear.has(cy)) byYear.set(cy, [])

  const years: Section[] = [...byYear.entries()]
    .filter(([y, ps]) => y === cy || ps.length > 0 || !removed.has(y))
    .sort((a, b) => b[0] - a[0])
    .map(([y, ps]) => {
      const cards: ReportCard[] = []
      for (const c of ps.flatMap((p) => p.cards)) {
        if (!cards.some((x) => kindOf(x) === kindOf(c))) cards.push(c)
      }
      cards.sort((a, b) => (kindOf(a) === 'overall' ? 0 : 1) - (kindOf(b) === 'overall' ? 0 : 1))
      const spec = yearSpec(y)
      return {
        key: periodKey(spec),
        spec,
        title: String(y),
        cards,
        current: y === cy,
        year: y,
        keys: ps.map((p) => p.key),
      }
    })
  const plain = (p: Pair): Section => ({ ...p, current: false, year: null, keys: [p.key] })
  const top = TOP.flatMap((t) =>
    rest.filter((p) => p.spec.kind === 'preset' && p.spec.preset === t),
  )
  const later = rest.filter((p) => !top.includes(p))
  return [...top.map(plain), ...years, ...later.map(plain)]
}

const CARD_NAMESPACE = 'b10c4e00-5e71-5000-8000-0000000000c9'

/** Stable id of a period's card, so two devices adding the same period offline converge. */
export const pairCardId = (spec: DateSpec, kind: CardKind) =>
  uuidv5(`report-pair|${periodKey(spec)}|${kind}`, CARD_NAMESPACE)

export interface Seed {
  id: string
  title: string
  config: CardConfig
}

/**
 * ClickUp's default Time Reporting dashboard: an Overall (by space) and a By Project (by list)
 * card for each period. Ids derive from the title, so two devices seeding offline converge.
 */
export function defaultCards(): Seed[] {
  const periods: [string, DateSpec][] = [
    ['This Month', { kind: 'preset', preset: 'month' }],
    ['This Week', { kind: 'preset', preset: 'week' }],
    ['Last Month', { kind: 'preset', preset: 'lastMonth' }],
    ['Last Week', { kind: 'preset', preset: 'lastWeek' }],
    // The owner's years of history; anyone else adds years once they have tracked time.
    ...(isOwner ? [2026, 2025, 2024, 2023, 2022, 2021] : []).map((y): [string, DateSpec] => [
      String(y),
      yearSpec(y),
    ]),
  ]
  return periods.flatMap(([name, date]) =>
    (['overall', 'project'] as const).map((kind) => {
      const title = `${name} - ${KIND_LABEL[kind]}`
      const config: CardConfig = { levels: levelsOf(kind), date }
      return { id: uuidv5(`report-card|${title}`, CARD_NAMESPACE), title, config }
    }),
  )
}

export const defaultConfig = (): CardConfig => ({ levels: ['list', 'task'], date: LAST_30 })

// --- card rows ----------------------------------------------------------------------------------

export type RowKind = 'space' | 'folder' | 'list' | 'task' | 'none'

export interface CardRow {
  /** Stable within a card: the key collapse state is stored under. */
  id: string
  kind: RowKind
  name: string
  /** "Space / Folder" of a list on By Project cards. */
  path: string
  color: string | null
  /** Set on space rows, for the space avatar. */
  spaceId: string | null
  trackedMs: number
  children: CardRow[]
}

export interface CardData {
  rows: CardRow[]
  trackedMs: number
}

interface Data {
  containers: Container[]
  items: Item[]
  entries: TimeEntry[]
  /** The labour scope: By Project cards list only its lists; null lists all. */
  scope?: Set<string> | null
}

interface Place {
  space: Container | null
  folder: Container | null
  list: Container
}

function placeOf(c: Container, byId: Map<string, Container>): Place {
  const chain: Container[] = []
  for (let cur: Container | undefined = c; cur && !chain.includes(cur);) {
    chain.push(cur)
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined
  }
  const top = chain[chain.length - 1]!
  const above = chain.slice(1)
  const folder =
    above.find((x) => x.source_kind === 'folder') ?? (chain.length >= 3 ? chain[1]! : null)
  const shown = folder && folder !== top && !folder.hidden ? folder : null
  return { space: top === c ? null : top, folder: shown, list: c }
}

const byTime = (a: CardRow, b: CardRow): number =>
  b.trackedMs - a.trackedMs || a.name.localeCompare(b.name)

type Node = Omit<CardRow, 'trackedMs' | 'children'>

/**
 * Tracked time (each entry's overlap with the range) of a card: Overall nests Space › Folder ›
 * List › Task, By Project lists each list with its path › Task. Entries without a live task
 * form "No task". The total equals `buildReport`'s.
 */
export function cardData(data: Data, range: Range, kind: CardKind, now: number): CardData {
  const containers = new Map(
    data.containers.filter((c) => c.deleted_at === null).map((c) => [c.id, c]),
  )
  const items = new Map(data.items.filter((i) => i.deleted_at === null).map((i) => [i.id, i]))
  const roots: CardRow[] = []
  const index = new Map<string, CardRow>()
  const add = (path: Node[], ms: number) => {
    let level = roots
    let key = ''
    for (const n of path) {
      key += `|${n.id}`
      let r = index.get(key)
      if (!r) {
        r = { ...n, trackedMs: 0, children: [] }
        index.set(key, r)
        level.push(r)
      }
      r.trackedMs += ms
      level = r.children
    }
  }
  const node = (c: Container, k: RowKind, extra: Partial<Node> = {}): Node => ({
    id: `g:${c.id}`,
    kind: k,
    name: c.name,
    path: '',
    color: c.color ?? null,
    spaceId: null,
    ...extra,
  })
  const noTask: Node = {
    id: NO_TASK_ID,
    kind: 'none',
    name: 'No task',
    path: '',
    color: null,
    spaceId: null,
  }
  const scopeSpaces = new Set<string>()
  if (data.scope)
    for (const id of data.scope) {
      const top = containers.get(id)
      if (top) scopeSpaces.add(placeOf(top, containers).space?.id ?? top.id)
    }
  const oneSpace = scopeSpaces.size === 1
  for (const e of data.entries) {
    const ms = entryTrackedMs(e, range, now)
    if (ms <= 0) continue
    const item = e.item_id ? items.get(e.item_id) : undefined
    const list = item ? containers.get(item.container_id) : undefined
    if (!item || !list) {
      add([noTask], ms)
      continue
    }
    const scoped = kind === 'project' && data.scope && data.scope.size > 0
    if (scoped && !data.scope!.has(list.id)) continue
    const place = placeOf(list, containers)
    const task: Node = {
      id: `t:${item.id}`,
      kind: 'task',
      name: item.name,
      path: '',
      color: null,
      spaceId: null,
    }
    if (kind === 'project') {
      // Inside a scope of one space the space name is redundant.
      const space = scoped && oneSpace ? null : place.space
      const path = [space?.name, place.folder?.name].filter(Boolean).join(' / ')
      add([node(list, 'list', { path }), task], ms)
    } else {
      const space = place.space ?? place.list
      const top = node(space, 'space', { spaceId: space.id })
      const mid = place.folder ? [node(place.folder, 'folder')] : []
      add(space === list ? [top, task] : [top, ...mid, node(list, 'list'), task], ms)
    }
  }
  const sort = (rows: CardRow[]) => {
    rows.sort(byTime)
    rows.forEach((r) => sort(r.children))
  }
  sort(roots)
  return { rows: roots, trackedMs: roots.reduce((a, r) => a + r.trackedMs, 0) }
}

/** CSV lines of the visible rows (expanded drill-downs included). */
export function exportRows(
  rows: CardRow[],
  isOpen: (id: string) => boolean,
  depth = 0,
): (string | number)[][] {
  return rows.flatMap((r) => [
    [depth, r.name, r.path, formatDuration(r.trackedMs), Math.round(r.trackedMs / 36_000) / 100],
    ...(isOpen(r.id) ? exportRows(r.children, isOpen, depth + 1) : []),
  ])
}
