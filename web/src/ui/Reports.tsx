import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useContainers, useEntries, useIsMobile, useItems, useNow, usePersisted } from '../app'
import { db } from '../data/db'
import { store } from '../data/store'
import { useSettings } from '../data/settings'
import { liveCards, makeReportCards, seedDefaultCards } from '../data/reportCards'
import { readStored } from '../lib/persist'
import {
  KIND_LABEL,
  cardConfigOf,
  cardData,
  cardKind,
  pairCardId,
  pairsOf,
  type CardKind,
  type Pair,
} from '../lib/reportCards'
import { dayKey, specRange, type DateSpec, type RangeOpts } from '../lib/reportRange'
import type { Container, Item, TimeEntry } from '../lib/types'
import { Button, ConfirmDialog, IconButton, Popover } from './controls'
import { CSV_HEAD, ReportsCard, cardCsv, downloadCsv } from './ReportsCard'
import { PeriodPicker } from './ReportsChips'
import { HeaderSlotContext, PageHeader } from './PageHeader'
import { Download, Plus } from './icons'

const cards = makeReportCards(store)
const KINDS: CardKind[] = ['overall', 'project']

interface Data {
  containers: Container[]
  items: Item[]
  entries: TimeEntry[]
}

const cardId = (p: Pair, kind: CardKind) =>
  p.cards.find((c) => cardKind(cardConfigOf(c)) === kind)?.id ?? pairCardId(p.spec, kind)
const cardTitle = (p: Pair, kind: CardKind) => `${p.title} – ${KIND_LABEL[kind]}`

/**
 * Time Reporting (screens §5): Overall and By Project cards paired per period, in a fixed
 * order, two pairs per row. Periods are added, changed and removed as pairs.
 */
export function Reports() {
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const settings = useSettings()
  const mobile = useIsMobile()
  const now = useNow(30_000)
  const list = useLiveQuery(() => liveCards(db), [], [])
  const data = useMemo(() => ({ containers, items, entries }), [containers, items, entries])
  const opts: RangeOpts = useMemo(
    () => ({ tz: settings.timeZone, weekStart: settings.weekStart }),
    [settings.timeZone, settings.weekStart],
  )
  const pairs = useMemo(() => pairsOf(list, settings.dateFormat), [list, settings.dateFormat])
  const rangeKey = useCallback(
    (s: DateSpec) => {
      const r = specRange(s, now, opts)
      return `${r.from}-${r.to}`
    },
    [now, opts],
  )
  const taken = useMemo(() => new Set(pairs.map((p) => rangeKey(p.spec))), [pairs, rangeKey])
  const years = useMemo(() => {
    const last = Number(dayKey(now, settings.timeZone).slice(0, 4))
    const starts = entries.filter((e) => e.deleted_at === null).map((e) => e.start_at)
    const first = starts.length
      ? Number(dayKey(Math.min(...starts), settings.timeZone).slice(0, 4))
      : last
    return Array.from({ length: last - Math.min(first, last) + 1 }, (_, i) => last - i)
  }, [entries, now, settings.timeZone])
  const [adding, setAdding] = useState<HTMLElement | null>(null)
  const [changing, setChanging] = useState<{ pair: Pair; el: HTMLElement } | null>(null)
  const [removing, setRemoving] = useState<Pair | null>(null)

  useEffect(() => {
    void seedDefaultCards(store)
  }, [])

  const exportAll = () => {
    const rows: (string | number)[][] = [['Card', ...CSV_HEAD]]
    for (const p of pairs) {
      const range = specRange(p.spec, now, opts)
      for (const kind of KINDS) {
        const open = new Set(readStored<string[]>(`block.reports.open.${cardId(p, kind)}`, []))
        const out = cardData(data, range, kind, now)
        rows.push(...cardCsv(out, (id) => open.has(id)).map((r) => [cardTitle(p, kind), ...r]))
      }
    }
    downloadCsv('time-reporting.csv', rows)
  }

  // Export and Add period sit in the page header (screens §5): labelled buttons on desktop,
  // icon buttons named by their label and tooltip on phones.
  const toolbar = mobile ? (
    <div className="rp-bar">
      <span className="spacer" />
      <IconButton label="Export" icon={<Download size={16} />} onClick={exportAll} />
      <IconButton
        label="Add period"
        icon={<Plus size={16} />}
        aria-haspopup="dialog"
        onClick={(e) => setAdding(e.currentTarget)}
      />
    </div>
  ) : (
    <div className="rp-bar">
      <span className="spacer" />
      <Button icon={<Download size={14} />} onClick={exportAll}>
        Export
      </Button>
      <Button
        icon={<Plus size={14} />}
        aria-haspopup="dialog"
        onClick={(e) => setAdding(e.currentTarget)}
      >
        Add period
      </Button>
    </div>
  )
  // Until the phone header offers a slot, the phone buttons keep their own row.
  const inHeader = !!useContext(HeaderSlotContext).el

  return (
    <div className="rp">
      {inHeader ? <PageHeader>{toolbar}</PageHeader> : toolbar}
      <div className="rp-grid">
        {pairs.flatMap((p) =>
          KINDS.map((kind) => (
            <Card
              key={`${p.key}|${kind}`}
              pair={p}
              kind={kind}
              data={data}
              now={now}
              opts={opts}
              containers={containers}
              onChange={(el) => setChanging({ pair: p, el })}
              onRemove={() => setRemoving(p)}
            />
          )),
        )}
      </div>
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
            const key = removing.key
            setRemoving(null)
            void cards.removePeriod(key)
          }}
        />
      )}
    </div>
  )
}

function Card({
  pair,
  kind,
  data,
  now,
  opts,
  containers,
  onChange,
  onRemove,
}: {
  pair: Pair
  kind: CardKind
  data: Data
  now: number
  opts: RangeOpts
  containers: Container[]
  onChange: (el: HTMLElement) => void
  onRemove: () => void
}) {
  const id = cardId(pair, kind)
  const title = cardTitle(pair, kind)
  const [open, setOpen] = usePersisted<string[]>(`block.reports.open.${id}`, [])
  const range = useMemo(() => specRange(pair.spec, now, opts), [pair.spec, now, opts])
  const out = useMemo(() => cardData(data, range, kind, now), [data, range, kind, now])
  const openSet = useMemo(() => new Set(open), [open])
  return (
    <ReportsCard
      id={id}
      title={title}
      kind={kind}
      out={out}
      open={open}
      onOpen={setOpen}
      containers={containers}
      onExport={() =>
        downloadCsv(`${title.replace(/[^\w-]+/g, '_')}.csv`, [
          CSV_HEAD,
          ...cardCsv(out, (rowId) => openSet.has(rowId)),
        ])
      }
      onChange={onChange}
      onRemove={onRemove}
    />
  )
}
