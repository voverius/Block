import { entryTrackedMs, NO_TASK_ID, plannedMs, type Range } from './report'
import { LAST_30, PRESETS, parseDay, type DateSpec, type Preset, type Unit } from './reportRange'
import { uuidv5 } from './uuid5'
import type { Container, Item, ReportCard, TimeEntry } from './types'

export type Level = 'space' | 'folder' | 'list' | 'task' | 'none'
export const LEVEL1: Level[] = ['space', 'folder', 'list', 'task']
export const LEVEL2: Level[] = ['task', 'none']
export const levelLabel = (l: Level) => l[0]!.toUpperCase() + l.slice(1)

/** What a dashboard card shows; stored as the JSON `config` of a `report_cards` row. */
export interface CardConfig {
  levels: [Level, Level]
  date: DateSpec
  /** Show the planned column (timed calendar blocks only). */
  planned: boolean
  /** Spans two grid columns. */
  wide: boolean
}

const isLevel = (v: unknown, from: Level[]): v is Level => from.includes(v as Level)
const PRESET_IDS = PRESETS.map((p) => p.preset)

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
    parseDay(d.from) !== null &&
    parseDay(d.to) !== null
  ) {
    return { kind: 'range', from: d.from, to: d.to }
  }
  return { kind: 'preset', preset: 'month' }
}

/** A stored config made safe: unknown or broken fields fall back to the defaults. */
export function parseConfig(raw: unknown): CardConfig {
  const c = (raw ?? {}) as Record<string, unknown>
  const lv = Array.isArray(c.levels) ? c.levels : []
  const l1: Level = isLevel(lv[0], LEVEL1) ? lv[0] : 'list'
  const l2: Level = l1 === 'task' ? 'none' : isLevel(lv[1], LEVEL2) ? lv[1] : 'task'
  return {
    levels: [l1, l2],
    date: parseDate(c.date),
    planned: c.planned === true,
    wide: c.wide === true,
  }
}

/** Grouping change that keeps the pair valid: the second level is none under "Task". */
export const withLevels = (c: CardConfig, l1: Level, l2: Level): CardConfig => ({
  ...c,
  levels: [l1, l1 === 'task' ? 'none' : l2],
})

const CARD_NAMESPACE = 'b10c4e00-5e71-5000-8000-0000000000c9'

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
    ...[2026, 2025, 2024, 2023, 2022, 2021].map((y): [string, DateSpec] => [
      String(y),
      { kind: 'range', from: `${y}-01-01`, to: `${y}-12-31` },
    ]),
  ]
  return periods.flatMap(([name, date]) =>
    (
      [
        ['Overall', 'space'],
        ['By Project', 'list'],
      ] as const
    ).map(([kind, l1]) => {
      const title = `${name} - ${kind}`
      const config: CardConfig = { levels: [l1, 'task'], date, planned: false, wide: false }
      return { id: uuidv5(`report-card|${title}`, CARD_NAMESPACE), title, config }
    }),
  )
}

export const defaultConfig = (): CardConfig => ({
  levels: ['list', 'task'],
  date: LAST_30,
  planned: false,
  wide: false,
})

export type RowKind = 'group' | 'task' | 'entry'

export interface CardRow {
  /** Stable within a card: the key collapse state is stored under. */
  id: string
  kind: RowKind
  name: string
  /** "Space / Folder" for lists, the list for tasks, the start for time entries. */
  path: string
  color: string | null
  /** Set on space rows, for the space avatar. */
  spaceId: string | null
  trackedMs: number
  plannedMs: number
  children: CardRow[]
}

export interface CardData {
  rows: CardRow[]
  trackedMs: number
  plannedMs: number
}

interface Data {
  containers: Container[]
  items: Item[]
  entries: TimeEntry[]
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
  return {
    space: top === c ? null : top,
    folder: folder === top ? null : (folder ?? null),
    list: c,
  }
}

interface Part {
  item: Item | null
  tracked: number
  planned: number
  entries: { entry: TimeEntry; ms: number }[]
}

const byTime = (a: CardRow, b: CardRow) =>
  b.trackedMs - a.trackedMs || b.plannedMs - a.plannedMs || a.name.localeCompare(b.name)

const stamp = (ms: number) => {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/**
 * Tracked time (overlap of each time entry with the range) and planned time (timed calendar
 * blocks only), grouped by the card's levels. Entries without a task, or with a deleted one,
 * form "No task". The totals equal `buildReport`'s.
 */
export function aggregate(data: Data, range: Range, config: CardConfig, now: number): CardData {
  const containers = new Map(
    data.containers.filter((c) => c.deleted_at === null).map((c) => [c.id, c]),
  )
  const items = new Map(data.items.filter((i) => i.deleted_at === null).map((i) => [i.id, i]))
  const parts = new Map<string, Part>()
  const part = (item: Item | null) => {
    const k = item?.id ?? NO_TASK_ID
    let p = parts.get(k)
    if (!p) parts.set(k, (p = { item, tracked: 0, planned: 0, entries: [] }))
    return p
  }
  for (const e of data.entries) {
    const ms = entryTrackedMs(e, range, now)
    if (ms <= 0) continue
    const p = part((e.item_id && items.get(e.item_id)) || null)
    p.tracked += ms
    p.entries.push({ entry: e, ms })
  }
  if (config.planned) {
    for (const i of items.values()) {
      const ms = plannedMs(i, range)
      if (ms > 0) part(i).planned += ms
    }
  }

  const entryRows = (p: Part): CardRow[] =>
    p.entries
      .sort((a, b) => a.entry.start_at - b.entry.start_at)
      .map(({ entry, ms }) => ({
        id: `e:${entry.id}`,
        kind: 'entry',
        name: entry.description?.trim() || 'Time entry',
        path: stamp(entry.start_at),
        color: null,
        spaceId: null,
        trackedMs: ms,
        plannedMs: 0,
        children: [],
      }))
  const taskRow = (p: Part): CardRow => {
    const list = p.item ? containers.get(p.item.container_id) : undefined
    return {
      id: p.item ? `t:${p.item.id}` : NO_TASK_ID,
      kind: 'task',
      name: p.item?.name ?? 'No task',
      path: list?.name ?? '',
      color: list?.color ?? null,
      spaceId: null,
      trackedMs: p.tracked,
      plannedMs: p.planned,
      children: entryRows(p),
    }
  }

  const [l1, l2] = config.levels
  let rows: CardRow[]
  if (l1 === 'task') {
    rows = [...parts.values()].map(taskRow)
  } else {
    const groups = new Map<string, { row: CardRow; parts: Part[] }>()
    for (const p of parts.values()) {
      const c = p.item ? containers.get(p.item.container_id) : undefined
      let key = NO_TASK_ID
      let row: Omit<CardRow, 'trackedMs' | 'plannedMs' | 'children'> = {
        id: NO_TASK_ID,
        kind: 'group',
        name: 'No task',
        path: '',
        color: null,
        spaceId: null,
      }
      if (p.item) {
        const place = c ? placeOf(c, containers) : null
        const g =
          l1 === 'space'
            ? place && (place.space ?? place.list)
            : l1 === 'folder'
              ? place?.folder
              : place?.list
        const space = place && (place.space ?? place.list)
        const path =
          l1 === 'list' && place
            ? [place.space?.name, place.folder && !place.folder.hidden ? place.folder.name : null]
                .filter(Boolean)
                .join(' / ')
            : l1 === 'folder'
              ? (place?.space?.name ?? '')
              : ''
        key = g?.id ?? `none:${l1}`
        row = {
          id: `g:${key}`,
          kind: 'group',
          name: g?.name ?? (l1 === 'folder' ? 'No folder' : 'No location'),
          path,
          color: g?.color ?? null,
          spaceId: l1 === 'space' ? (space?.id ?? null) : null,
        }
      }
      const cur = groups.get(key) ?? {
        row: { ...row, trackedMs: 0, plannedMs: 0, children: [] },
        parts: [],
      }
      cur.parts.push(p)
      cur.row.trackedMs += p.tracked
      cur.row.plannedMs += p.planned
      groups.set(key, cur)
    }
    rows = [...groups.values()].map(({ row, parts: ps }) => {
      if (l2 === 'task') {
        row.children = row.id === NO_TASK_ID ? entryRows(ps[0]!) : ps.map(taskRow).sort(byTime)
      }
      return row
    })
  }
  rows.sort(byTime)
  return {
    rows,
    trackedMs: rows.reduce((a, r) => a + r.trackedMs, 0),
    plannedMs: rows.reduce((a, r) => a + r.plannedMs, 0),
  }
}

/** CSV lines of the visible rows (expanded drill-downs included). */
export function exportRows(
  rows: CardRow[],
  isOpen: (id: string) => boolean,
  depth = 0,
): (string | number)[][] {
  return rows.flatMap((r) => [
    [depth, r.name, r.path, Math.round(r.trackedMs / 1000), Math.round(r.plannedMs / 1000)],
    ...(isOpen(r.id) ? exportRows(r.children, isOpen, depth + 1) : []),
  ])
}

export const cardConfigOf = (c: ReportCard): CardConfig => parseConfig(c.config)
