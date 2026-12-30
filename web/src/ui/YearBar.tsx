import { useLiveCached, useTable } from '../lib/sharedLive'
import { useMemo, useRef, useState } from 'react'
import { db } from '../data/db'
import { organiseRecords, useCurrentBuild } from '../data/organise'
import { useSettings } from '../data/settings'
import { useEntries, useIsMobile, useItems, useNow, usePersisted } from '../app'
import { formatTracked } from '../lib/format'
import { findYearlyParents, type OrganiseRecord } from '../lib/organise'
import {
  matchesStatus,
  YEAR_LIST_KEY,
  yearListName,
  normalizePrefs,
  rangeOf,
  sessionsIn,
  totalsOf,
  yearsIn,
  type StatusFilter,
  type YearMode,
  type YearPrefs,
} from '../lib/year'
import type { Item } from '../lib/types'
import { IconButton, Menu, Select, type MenuItem } from './controls'
import { Ellipsis } from './icons'
import { PageHeader } from './PageHeader'
import { LegacyDialog, OrganiseDialog, UndoDialog } from './OrganiseDialogs'

/** The year views are on by default for one list, named in Settings. Any list can save them. */
const defaultOn = (name: string, chosen: string) =>
  !!chosen.trim() && name.trim().toLowerCase() === chosen.trim().toLowerCase()

export const yearViewId = (listId: string) => `default.year.${listId}`
export const isYearView = (id: string) => id.startsWith('default.year.')

const MODES: { mode: YearMode; label: string }[] = [
  { mode: 'month', label: 'This month' },
  { mode: 'year', label: 'By year' },
  { mode: 'all', label: 'All time' },
]
const STATUS_LABELS: Record<StatusFilter, string> = {
  all: 'All sessions',
  complete: 'Completed',
  cancelled: 'Cancelled',
  open: 'Not done yet',
}

/**
 * A list's year views: the saved choice (month, year or all time, per list and device), the
 * sessions it keeps, and everything the bar above them shows. `enabled` is false for lists
 * that have not got year views (everything but the Gym until saved), which then change nothing.
 */
export function useYearView(listId: string | null, listName: string, rows: Item[]) {
  const allItems = useItems()
  const entries = useEntries()
  const cfg = useSettings()
  const now = useNow(60_000)
  const tz = cfg.timeZone
  const key = `block.year.${listId ?? 'none'}`
  const [stored, setStored] = usePersisted<unknown>(key, null)
  const prefs = useMemo(() => normalizePrefs(stored), [stored])
  const setPrefs = (p: Partial<YearPrefs>) => setStored({ ...prefs, ...p })

  const settings = useTable('budget_settings')
  const records = useMemo(
    () => organiseRecords(settings).filter((r) => r.listId === listId),
    [settings, listId],
  )
  const chosen = yearListName(settings.find((s) => s.id === YEAR_LIST_KEY))
  const parents = useMemo(
    () => (listId ? findYearlyParents(allItems, listId) : []),
    [allItems, listId],
  )
  const enabled = !!listId && (stored !== null || defaultOn(listName, chosen) || records.length > 0)
  const parentIds = useMemo(() => new Set(parents.map((p) => p.id)), [parents])
  const sessions = useMemo(() => rows.filter((i) => !parentIds.has(i.id)), [rows, parentIds])
  const range = useMemo(() => rangeOf(prefs, now, tz), [prefs, now, tz])
  const inRange = useMemo(() => sessionsIn(sessions, range), [sessions, range])

  const shown = useMemo(() => {
    if (!enabled) return rows
    const base = prefs.mode === 'all' && prefs.status === 'all' ? rows : inRange
    return base.filter((i) => matchesStatus(i, prefs.status))
  }, [enabled, rows, inRange, prefs.mode, prefs.status])

  const ids = useMemo(() => inRange.map((i) => i.id), [inRange])
  const fields = useLiveCached(
    `yb:${listId ?? ''}`,
    async () => ({
      defs: (await db.field_defs.toArray()).filter((d) => d.deleted_at === null),
      values: ids.length ? await db.field_values.where('item_id').anyOf(ids).toArray() : [],
    }),
    [ids],
    { defs: [], values: [] },
  )
  const totals = useMemo(() => {
    const values = new Map<string, unknown>()
    for (const v of fields.values)
      if (v.deleted_at === null) values.set(`${v.item_id}|${v.field_def_id}`, v.value)
    const defs = new Map(fields.defs.map((d) => [d.id, d]))
    return totalsOf(inRange, entries, range, defs, values, now, sessions)
  }, [inRange, entries, range, fields, now, sessions])

  const years = useMemo(() => yearsIn(sessions, now, tz), [sessions, now, tz])
  const applied = records.find((r) => r.state === 'applied') ?? null
  const undated =
    prefs.mode === 'all' ? sessions.filter((i) => !(i.due_at ?? i.start_at)).length : 0
  return {
    enabled,
    prefs,
    setPrefs,
    shown,
    totals,
    years,
    range,
    undated,
    parent: parents[0] ?? null,
    dismissed: records.some((r) => r.state === 'dismissed' && parentIds.has(r.parentId)),
    applied,
    items: allItems,
  }
}

export type YearView = ReturnType<typeof useYearView>

/** The quiet one-line prompt in the list header while a yearly parent exists. */
export function YearPrompt({ view, listName }: { view: YearView; listName: string }) {
  const [open, setOpen] = useState(false)
  const parent = view.parent
  const current = useCurrentBuild()
  if (!view.enabled || !parent || view.dismissed || !current) return null
  return (
    <div className="yb-prompt" role="note">
      <span>
        {parent.name} is a yearly parent.{' '}
        <button className="link yb-prompt-go" onClick={() => setOpen(true)}>
          Organise sessions by year…
        </button>
      </span>
      <button
        className="yb-prompt-x"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={() => void import('../data/organise').then((m) => m.organise.dismiss(parent.id))}
      >
        ×
      </button>
      {open && (
        <OrganiseDialog parent={parent} listName={listName} onClose={() => setOpen(false)} />
      )}
    </div>
  )
}

/** This month | By year | All time, the year, the status filter, the totals and the menu. */
export function YearBar({
  view,
  listName,
  onOpen,
}: {
  view: YearView
  listName: string
  onOpen: (id: string) => void
}) {
  const { prefs, totals, range } = view
  const phone = useIsMobile()
  const [menu, setMenu] = useState(false)
  const [dialog, setDialog] = useState<'organise' | 'undo' | 'legacy' | null>(null)
  // The record the undo dialog was opened with: it stays up to show conflicts after the undo.
  const [undoing, setUndoing] = useState<OrganiseRecord | null>(null)
  const menuRef = useRef<HTMLButtonElement>(null)
  const current = useCurrentBuild()
  const year = range.year
  const period =
    prefs.mode === 'month' ? 'this month' : prefs.mode === 'year' ? 'in year' : 'in total'
  const items: MenuItem[] = [
    ...(view.parent && current
      ? [{ label: 'Organise sessions by year…', onClick: () => setDialog('organise') }]
      : []),
    ...(view.applied
      ? [
          {
            label: 'Undo organisation',
            onClick: () => {
              setUndoing(view.applied)
              setDialog('undo')
            },
          },
          { label: 'Legacy summary', onClick: () => setDialog('legacy') },
        ]
      : []),
  ]
  if (!items.length) items.push({ label: 'Nothing to organise', disabled: true })
  const applied: OrganiseRecord | null = view.applied
  return (
    <>
      <PageHeader
        sub={
          <div className="yb" role="region" aria-label="Sessions by period">
            <div className="yb-row">
              {phone ? (
                <Select
                  label="Period"
                  hideLabel
                  className="yb-select"
                  value={prefs.mode}
                  options={MODES.map((m) => ({ value: m.mode, label: m.label }))}
                  onChange={(mode) => view.setPrefs({ mode })}
                />
              ) : (
                <div className="yb-seg" role="group" aria-label="Period">
                  {MODES.map((m) => (
                    <button
                      key={m.mode}
                      className={prefs.mode === m.mode ? 'on' : ''}
                      aria-pressed={prefs.mode === m.mode}
                      onClick={() => view.setPrefs({ mode: m.mode })}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
              {prefs.mode === 'year' && (
                <Select
                  label="Year"
                  hideLabel
                  className="yb-select"
                  value={String(year)}
                  options={view.years.map((y) => ({ value: String(y), label: String(y) }))}
                  onChange={(v) => view.setPrefs({ year: Number(v) })}
                />
              )}
              <Select
                label="Status"
                hideLabel
                className="yb-select"
                value={prefs.status}
                options={(Object.keys(STATUS_LABELS) as StatusFilter[]).map((s) => ({
                  value: s,
                  label: STATUS_LABELS[s],
                }))}
                onChange={(v) => view.setPrefs({ status: v })}
              />
              <span className="yb-grow" />
              <IconButton
                ref={menuRef}
                label={`${listName} menu`}
                icon={<Ellipsis size={16} />}
                aria-haspopup="menu"
                aria-expanded={menu}
                onClick={() => setMenu(!menu)}
              />
              {menu && (
                <Menu
                  anchor={menuRef}
                  label={`${listName} menu`}
                  items={items}
                  onClose={() => setMenu(false)}
                />
              )}
            </div>
            <div className="yb-totals" aria-live="polite">
              <span>
                Completed <b>{totals.completed}</b>
              </span>
              <span>
                Cancelled <b>{totals.cancelled}</b>
              </span>
              <span>
                Tracked {period} <b>{formatTracked(totals.trackedMs)}</b>
              </span>
              {totals.metrics.map((m) => (
                <span key={m.id}>
                  {m.name} <b>{Math.round(m.total).toLocaleString('en-US')}</b>
                </span>
              ))}
              {view.undated > 0 && (
                <span>
                  Undated <b>{view.undated}</b>
                </span>
              )}
            </div>
            <p className="yb-note">Sessions use due dates. Tracked time uses entry dates.</p>
          </div>
        }
      />
      {dialog === 'organise' && view.parent && (
        <OrganiseDialog parent={view.parent} listName={listName} onClose={() => setDialog(null)} />
      )}
      {dialog === 'undo' && undoing && (
        <UndoDialog record={undoing} items={view.items} onClose={() => setDialog(null)} />
      )}
      {dialog === 'legacy' && applied && (
        <LegacyDialog
          record={applied}
          items={view.items}
          onOpen={(id) => {
            setDialog(null)
            onOpen(id)
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  )
}
