import { useEffect, useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useContainers, useEntries, useItems, useNow } from '../app'
import { db } from '../data/db'
import { store } from '../data/store'
import { liveCards, makeReportCards, seedDefaultCards } from '../data/reportCards'
import { undoStack } from '../lib/undo'
import { uuidv7 } from '../lib/uuid'
import { aggregate, cardConfigOf, defaultConfig, exportRows } from '../lib/reportCards'
import { readStored } from '../lib/persist'
import { rangeText, specRange } from '../lib/reportRange'
import { CSV_HEAD, downloadCsv, ReportsCard, type CardActions } from './ReportsCard'
import { Download, Plus } from './icons'

const cards = makeReportCards(store)

export function Reports() {
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const now = useNow(30_000)
  const list = useLiveQuery(() => liveCards(db), [], [])
  const data = useMemo(() => ({ containers, items, entries }), [containers, items, entries])

  useEffect(() => {
    void seedDefaultCards(store)
  }, [])

  const actions: CardActions = useMemo(
    () => ({
      rename: (id, title) => void cards.rename(id, title),
      configure: (id, c) => void cards.configure(id, c),
      duplicate: (id) => void cards.duplicate(id, uuidv7()),
      remove: (id) => {
        void cards.remove(id)
        undoStack.push('Deleted card', async () => {
          await store.update('report_cards', id, { deleted_at: null })
        })
      },
      move: (id, delta) => {
        const at = list.findIndex((c) => c.id === id)
        if (at >= 0) void cards.moveTo(id, at + delta)
      },
      dropOn: (dragged, target) => {
        const to = list.findIndex((c) => c.id === target)
        if (to >= 0) void cards.moveTo(dragged, to)
      },
    }),
    [list],
  )

  const exportAll = () => {
    const rows: (string | number)[][] = [['Card', ...CSV_HEAD]]
    for (const c of list) {
      const config = cardConfigOf(c)
      const range = specRange(config.date, now)
      const open = new Set(readStored<string[]>(`block.reports.open.${c.id}`, []))
      const out = aggregate(data, range, config, now)
      rows.push(...exportRows(out.rows, (id) => open.has(id)).map((r) => [c.title, ...r]), [
        c.title,
        0,
        'Total',
        rangeText(range),
        Math.round(out.trackedMs / 1000),
        Math.round(out.plannedMs / 1000),
      ])
    }
    downloadCsv('time-reporting.csv', rows)
  }
  const autoLayout = () => {
    for (const c of list) {
      const config = cardConfigOf(c)
      if (config.wide) void cards.configure(c.id, { ...config, wide: false })
    }
  }

  return (
    <div className="reports">
      <div className="rc-bar">
        <h2>Time Reporting</h2>
        <span className="grow" />
        <button className="btn auto" onClick={autoLayout}>
          Auto layout
        </button>
        <button className="btn" onClick={exportAll} disabled={!list.length}>
          <Download size={14} /> Export
        </button>
        <button
          className="btn primary"
          onClick={() => void cards.add('New card', defaultConfig(), uuidv7())}
        >
          <Plus size={14} /> Card
        </button>
      </div>
      <div className="rc-grid">
        {list.map((c, i) => (
          <ReportsCard
            key={c.id}
            card={c}
            now={now}
            data={data}
            first={i === 0}
            last={i === list.length - 1}
            actions={actions}
          />
        ))}
      </div>
      {!list.length && <p className="muted">No cards. Add one with + Card.</p>}
    </div>
  )
}
