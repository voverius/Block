import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react'
import { useShared, useTable } from '../lib/sharedLive'
import { SCOPE_KEY, parseScope, scopeContainers } from '../lib/budget'
import { useContainers, useEntries, useIsMobile, useItems, useNow, usePersisted } from '../app'
import { db } from '../data/db'
import { store } from '../data/store'
import { useSettings } from '../data/settings'
import { allCards, makeReportCards, seedDefaultCards } from '../data/reportCards'
import { readStored } from '../lib/persist'
import {
  KIND_LABEL,
  cardConfigOf,
  cardData,
  cardKind,
  pairCardId,
  sectionsOf,
  type CardKind,
  type Section,
} from '../lib/reportCards'
import { dayKey, specRange, type DateSpec, type RangeOpts } from '../lib/reportRange'
import {
  NO_LAYOUT,
  isDefaultLayout,
  linesOf,
  movePeriod,
  placePeriods,
  stepPeriod,
} from '../lib/reportLayout'
import type { Container, Item, TimeEntry } from '../lib/types'
import {
  Button,
  ConfirmDialog,
  IconButton,
  Menu,
  Popover,
  showToast,
  type MenuItem,
} from './controls'
import { ResizeEdges, isWide, useArrange, useReportLayout } from './ReportsArrange'
import { CSV_HEAD, ReportsCard, cardCsv, downloadCsv } from './ReportsCard'
import { PeriodPicker } from './ReportsChips'
import { PageHeader } from './PageHeader'
import { Download, Ellipsis, GripVertical, Plus } from './icons'

const cards = makeReportCards(store)
const KINDS: CardKind[] = ['overall', 'project']

interface Data {
  containers: Container[]
  items: Item[]
  entries: TimeEntry[]
}

const cardId = (p: Section, kind: CardKind) =>
  p.cards.find((c) => cardKind(cardConfigOf(c)) === kind)?.id ?? pairCardId(p.spec, kind)
const cardTitle = (p: Section, kind: CardKind) => `${p.title} – ${KIND_LABEL[kind]}`

/**
 * Time Reporting (screens §5): one section per period, each with its Overall and By Project
 * cards side by side (one column on a phone). The current year is computed, never stored.
 */
export function Reports() {
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const settings = useSettings()
  const mobile = useIsMobile()
  const now = useNow(30_000)
  const list = useShared(
    'report_cards',
    () => allCards(db),
    [] as Awaited<ReturnType<typeof allCards>>,
  )
  const budgetRows = useTable('budget_settings')
  // The spaces Labour/Budget bills; By Project cards list only their lists, or all if none.
  const scope = useMemo(
    () => scopeContainers(containers, parseScope(budgetRows.find((s) => s.id === SCOPE_KEY))),
    [containers, budgetRows],
  )
  const data = useMemo(
    () => ({ containers, items, entries, scope }),
    [containers, items, entries, scope],
  )
  const opts: RangeOpts = useMemo(
    () => ({ tz: settings.timeZone, weekStart: settings.weekStart }),
    [settings.timeZone, settings.weekStart],
  )
  const years = useMemo(() => {
    const last = Number(dayKey(now, settings.timeZone).slice(0, 4))
    const starts = entries.filter((e) => e.deleted_at === null).map((e) => e.start_at)
    const first = starts.length
      ? Number(dayKey(Math.min(...starts), settings.timeZone).slice(0, 4))
      : last
    return Array.from({ length: last - Math.min(first, last) + 1 }, (_, i) => last - i)
  }, [entries, now, settings.timeZone])
  const pairs = useMemo(
    () => sectionsOf(list, now, settings.timeZone, settings.dateFormat, years.at(-1)),
    [list, now, settings.timeZone, settings.dateFormat, years],
  )
  const rangeKey = useCallback(
    (s: DateSpec) => {
      const r = specRange(s, now, opts)
      return `${r.from}-${r.to}`
    },
    [now, opts],
  )
  const taken = useMemo(() => new Set(pairs.map((p) => rangeKey(p.spec))), [pairs, rangeKey])
  // The owner's order and sizes (lib/reportLayout), synced with the settings.
  const root = useRef<HTMLDivElement>(null)
  const state = useReportLayout()
  const placed = useMemo(() => placePeriods(pairs, state.layout), [pairs, state.layout])
  const shown = placed.map((at) => ({ at, p: pairs.find((p) => p.key === at.key)! }))
  const arrange = useArrange(root, state, placed)
  /** One line up or down where periods share lines, one place where each has its own. */
  const step = (key: string, dir: -1 | 1) => {
    if (!isWide()) return state.save(stepPeriod(state.layout, placed, key, dir))
    const lines = linesOf(placed)
    const i = lines.findIndex((l) => l.some((p) => p.key === key))
    const mates = lines[i]!.filter((p) => p.key !== key)
    const target = (mates.length ? mates : lines[i + dir])?.[0]
    if (target)
      state.save(movePeriod(state.layout, placed, key, target.key, dir < 0 ? 'top' : 'bottom'))
  }
  const resetLayout = () => {
    const was = state.layout
    state.save(NO_LAYOUT)
    showToast({ text: 'Layout reset', action: { label: 'Undo', run: () => state.save(was) } })
  }
  const [adding, setAdding] = useState<HTMLElement | null>(null)
  const [changing, setChanging] = useState<{ pair: Section; el: HTMLElement } | null>(null)
  const [removing, setRemoving] = useState<Section | null>(null)

  useEffect(() => {
    void seedDefaultCards(store)
  }, [])

  const csvRows = (ps: Section[]) => {
    const rows: (string | number)[][] = [['Card', ...CSV_HEAD]]
    for (const p of ps) {
      const range = specRange(p.spec, now, opts)
      for (const kind of KINDS) {
        const open = new Set(readStored<string[]>(`block.reports.open.${cardId(p, kind)}`, []))
        const out = cardData(data, range, kind, now)
        rows.push(...cardCsv(out, (id) => open.has(id)).map((r) => [cardTitle(p, kind), ...r]))
      }
    }
    return rows
  }
  const exportAll = () => downloadCsv('time-reporting.csv', csvRows(pairs))

  // Export and + Period sit at the right of the page toolbar (design-r8 B). Phones have no
  // toolbar here: + Period follows the last period, and there is no export.
  const barActions = (
    <>
      <Button icon={<Download size={14} />} onClick={exportAll}>
        Export
      </Button>
      <Button
        variant="primary"
        icon={<Plus size={14} />}
        aria-haspopup="dialog"
        aria-label="Add period"
        onClick={(e) => setAdding(e.currentTarget)}
      >
        Period
      </Button>
    </>
  )

  return (
    <div className={`rp${arrange.moving ? ' moving' : ''}`}>
      {!mobile && <PageHeader actions={barActions} />}
      <div className="rp-list" ref={root}>
        {shown.map(({ p, at }, i) => (
          <section
            key={p.key}
            className={`rp-sec${at.h === null ? '' : ' sized'}${arrange.moving === p.key ? ' moved' : ''}`}
            style={
              {
                gridColumn: `${at.row ? '1 / ' : ''}span ${at.w}`,
                '--rp-split': at.split,
                ...(at.h === null ? {} : { '--rp-h': `${at.h}px` }),
              } as CSSProperties
            }
            data-period={p.key}
            aria-label={p.title}
          >
            <header
              className="rp-sec-head rp-grab"
              onPointerDown={(e) => arrange.start(e, p.key, p.title)}
            >
              <h2 className="rp-sec-h">{p.title}</h2>
              <GripVertical size={14} className="rp-grip" aria-hidden />
              {p.current && <span className="rp-sec-note">This year</span>}
              <span className="spacer" />
              <SectionMenu
                section={p}
                onExport={() =>
                  downloadCsv(`${p.title.replace(/[^\w-]+/g, '_')}.csv`, csvRows([p]))
                }
                onChange={(el) => setChanging({ pair: p, el })}
                onRemove={() => setRemoving(p)}
                onUp={i > 0 ? () => step(p.key, -1) : undefined}
                onDown={i < shown.length - 1 ? () => step(p.key, 1) : undefined}
                onReset={isDefaultLayout(state.layout) ? undefined : resetLayout}
              />
            </header>
            <div className="rp-cols">
              {(at.flip && !mobile ? [...KINDS].reverse() : KINDS).map((kind) => (
                <Card
                  key={kind}
                  pair={p}
                  kind={kind}
                  data={data}
                  now={now}
                  opts={opts}
                  containers={containers}
                  onGrab={(e) => arrange.start(e, p.key, cardTitle(p, kind))}
                />
              ))}
              <ResizeEdges period={at} title={p.title} placed={placed} state={state} />
            </div>
          </section>
        ))}
      </div>
      {mobile && (
        <Button
          className="rp-add"
          icon={<Plus size={14} />}
          aria-haspopup="dialog"
          onClick={(e) => setAdding(e.currentTarget)}
        >
          Add period
        </Button>
      )}
      {arrange.overlay}
      {!pairs.length && <p className="rp-none">No periods. Add one with Add period.</p>}
      {adding && (
        <Popover label="Add period" anchor={{ current: adding }} onClose={() => setAdding(null)}>
          <PeriodPicker
            taken={taken}
            rangeKey={rangeKey}
            years={years}
            now={now}
            onPick={(spec: DateSpec) => {
              setAdding(null)
              void cards.addPeriod(spec)
            }}
          />
        </Popover>
      )}
      {changing && (
        <Popover
          label={`Change ${changing.pair.title}`}
          anchor={{ current: changing.el }}
          onClose={() => setChanging(null)}
        >
          <PeriodPicker
            current={changing.pair.spec}
            taken={taken}
            rangeKey={rangeKey}
            years={years}
            now={now}
            onPick={(spec) => {
              const key = changing.pair.key
              setChanging(null)
              void cards.changePeriod(key, spec)
            }}
          />
        </Popover>
      )}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.title}?`}
          message="Both cards of this period leave the dashboard. Tracked time is not touched."
          confirmLabel="Remove period"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const gone = removing
            setRemoving(null)
            void cards.removeSection(gone.keys, gone.spec)
          }}
        />
      )}
    </div>
  )
}

/** The period's `…` menu: export, change and remove (the current year can only export). */
function SectionMenu({
  section,
  onExport,
  onChange,
  onRemove,
  onUp,
  onDown,
  onReset,
}: {
  section: Section
  onExport: () => void
  onChange: (anchor: HTMLElement) => void
  onRemove: () => void
  onUp?: () => void
  onDown?: () => void
  /** Only while something was moved or resized. */
  onReset?: () => void
}) {
  const [open, setOpen] = useState(false)
  const more = useRef<HTMLButtonElement>(null)
  const items: MenuItem[] = [{ label: 'Export CSV', onClick: onExport }]
  // A year is named by its number, so it is not moved to another period; the current year stays.
  if (section.year === null) {
    items.push({ label: 'Change period…', onClick: () => more.current && onChange(more.current) })
  }
  if (onUp) items.push({ label: 'Move up', onClick: onUp })
  if (onDown) items.push({ label: 'Move down', onClick: onDown })
  if (onReset) items.push({ label: 'Reset layout', onClick: onReset })
  const menu = section.current
    ? items
    : [...items, { label: 'Remove period', danger: true, onClick: onRemove }]
  return (
    <>
      <IconButton
        ref={more}
        label="Period menu"
        icon={<Ellipsis size={16} />}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <Menu label="Period menu" anchor={more} onClose={() => setOpen(false)} items={menu} />
      )}
    </>
  )
}

function Card({
  pair,
  kind,
  data,
  now,
  opts,
  containers,
  onGrab,
}: {
  pair: Section
  kind: CardKind
  data: Data
  now: number
  opts: RangeOpts
  containers: Container[]
  onGrab: (e: PointerEvent<HTMLElement>) => void
}) {
  const id = cardId(pair, kind)
  const [open, setOpen] = usePersisted<string[]>(`block.reports.open.${id}`, [])
  const range = useMemo(() => specRange(pair.spec, now, opts), [pair.spec, now, opts])
  const out = useMemo(() => cardData(data, range, kind, now), [data, range, kind, now])
  return (
    <ReportsCard
      id={id}
      title={KIND_LABEL[kind]}
      label={cardTitle(pair, kind)}
      kind={kind}
      out={out}
      open={open}
      onOpen={setOpen}
      containers={containers}
      onGrab={onGrab}
    />
  )
}
