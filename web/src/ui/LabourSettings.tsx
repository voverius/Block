import { useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useContainers } from '../app'
import { budget } from '../data/budget'
import { db } from '../data/db'
import {
  RATE_KEY,
  SCOPE_KEY,
  checkState,
  madridDay,
  isDay,
  parseMoney,
  parseRates,
  parseScope,
  scopeContainers,
  scopeRoots,
  scopeSummary,
  scopeTree,
  toggleScope,
  type Rate,
  type ScopeNode,
} from '../lib/budget'
import { formatMoneyExact } from '../lib/format'
import { dayText, parseDayText } from '../lib/settings'
import { useSettings } from '../data/settings'
import { CalendarClock, ChevronDown, ChevronRight, Folder, Plus, Trash2 } from './icons'

/** Hourly rate history and the labour scope; rendered inside Settings. */
export function LabourSettings() {
  return (
    <div className="ls">
      <RateHistory />
      <ScopePicker />
    </div>
  )
}

function RateHistory() {
  const settings = useLiveQuery(() => db.budget_settings.toArray(), [], [])
  const rates = useMemo(() => parseRates(settings.find((s) => s.id === RATE_KEY)), [settings])
  const newest = [...rates].reverse()
  const { dateFormat } = useSettings()
  const [adding, setAdding] = useState(false)
  return (
    <div className="ls-block">
      <h4>Hourly rate</h4>
      <p className="ls-hint">The rate in force on a day is the latest one that started by then.</p>
      <div className="ls-table" role="table" aria-label="Hourly rate history">
        <div className="ls-row ls-head" role="row">
          <span>Effective from</span>
          <span className="num">Rate</span>
          <span />
        </div>
        {newest.map((r, i) => (
          <div className="ls-row" role="row" key={r.valid_from}>
            <span>
              {dayText(r.valid_from, dateFormat)}
              {i === 0 && <span className="ls-now">current</span>}
            </span>
            <span className="num">{formatMoneyExact(r.rate)}/h</span>
            {rates.length > 1 ? (
              <button
                className="ls-act"
                aria-label={`Remove rate from ${dayText(r.valid_from, dateFormat)}`}
                title="Remove"
                onClick={() => void budget.saveRates(rates.filter((x) => x !== r))}
              >
                <Trash2 size={14} />
              </button>
            ) : (
              <span />
            )}
          </div>
        ))}
        {adding ? (
          <AddRate rates={rates} onDone={() => setAdding(false)} />
        ) : (
          <button className="ls-row ls-add" onClick={() => setAdding(true)}>
            <span className="ls-addl">
              <Plus size={14} /> Add rate change
            </span>
          </button>
        )}
      </div>
    </div>
  )
}

function AddRate({ rates, onDone }: { rates: Rate[]; onDone: () => void }) {
  const { dateFormat } = useSettings()
  const [typed, setFromText] = useState<string | null>(null)
  // Until the owner types, the date follows the Date format setting (even once it loads).
  const fromText = typed ?? dayText(madridDay(Date.now()), dateFormat)
  const picker = useRef<HTMLInputElement>(null)
  const from = parseDayText(fromText, dateFormat) ?? ''
  const [rate, setRate] = useState('')
  const cents = parseMoney(rate)
  const bad = rate !== '' && (cents === null || cents <= 0)
  const valid = isDay(from) && cents !== null && cents > 0
  const replaces = rates.some((r) => r.valid_from === from)

  async function save() {
    if (!valid || cents === null) return
    const rest = rates.filter((r) => r.valid_from !== from)
    await budget.saveRates([...rest, { valid_from: from, rate: cents }])
    onDone()
  }
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      void save()
    } else if (e.key === 'Escape') {
      e.stopPropagation()
      onDone()
    }
  }
  return (
    <div className="ls-row ls-edit" role="row" onKeyDown={keys}>
      <span className="ls-date">
        <input
          type="text"
          aria-label="Effective from"
          aria-invalid={fromText !== '' && !from}
          placeholder={{ iso: 'yyyy-mm-dd', dmy: 'dd/mm/yyyy', mdy: 'mm/dd/yyyy' }[dateFormat]}
          value={fromText}
          onChange={(e) => setFromText(e.target.value)}
        />
        <button
          type="button"
          className="ls-act"
          aria-label="Pick a date"
          title="Pick a date"
          onClick={() => picker.current?.showPicker?.()}
        >
          <CalendarClock size={14} />
        </button>
        <input
          ref={picker}
          className="ls-native"
          type="date"
          tabIndex={-1}
          aria-hidden
          value={from}
          onChange={(e) => e.target.value && setFromText(dayText(e.target.value, dateFormat))}
        />
      </span>
      <input
        className="num"
        aria-label="New hourly rate in euro"
        aria-invalid={bad}
        placeholder="Rate, EUR/h"
        inputMode="decimal"
        autoFocus
        value={rate}
        onChange={(e) => setRate(e.target.value)}
      />
      <span className="ls-btns">
        <button className="btn primary" disabled={!valid} onClick={() => void save()}>
          Save
        </button>
        <button className="btn" onClick={onDone}>
          Cancel
        </button>
      </span>
      {(bad || replaces) && (
        <span className="ls-note" role="status">
          {bad ? 'The rate must be above zero.' : 'This replaces the rate of that day.'}
        </span>
      )}
    </div>
  )
}

function ScopePicker() {
  const containers = useContainers()
  const settings = useLiveQuery(() => db.budget_settings.toArray(), [], [])
  const chosen = useMemo(() => parseScope(settings.find((s) => s.id === SCOPE_KEY)), [settings])
  const scope = useMemo(() => scopeContainers(containers, chosen), [containers, chosen])
  const tree = useMemo(() => scopeTree(containers), [containers])
  const [open, setOpen] = useState<Set<string>>(new Set())
  const toggleOpen = (id: string) => {
    const next = new Set(open)
    if (!next.delete(id)) next.add(id)
    setOpen(next)
  }
  const pick = (n: ScopeNode) =>
    void budget.saveScope(scopeRoots(tree, toggleScope(tree, scope, n)))

  return (
    <div className="ls-block">
      <h4>Labour scope</h4>
      <p className="ls-hint">Time tracked on tasks in the ticked lists counts as labour.</p>
      <p className="ls-summary">{scopeSummary(tree, scope)}</p>
      <div className="ls-tree" role="tree" aria-label="Labour scope">
        {tree.map((n) => (
          <Node
            key={n.id}
            n={n}
            depth={0}
            scope={scope}
            open={open}
            onOpen={toggleOpen}
            onPick={pick}
          />
        ))}
      </div>
    </div>
  )
}

function Node({
  n,
  depth,
  scope,
  open,
  onOpen,
  onPick,
}: {
  n: ScopeNode
  depth: number
  scope: Set<string>
  open: Set<string>
  onOpen: (id: string) => void
  onPick: (n: ScopeNode) => void
}) {
  const state = checkState(n, scope)
  const expanded = open.has(n.id)
  const has = n.children.length > 0
  return (
    <>
      <div
        className="ls-node"
        role="treeitem"
        aria-expanded={has ? expanded : undefined}
        aria-selected={state === 'on'}
        style={{ paddingLeft: 6 + depth * 20 }}
      >
        {has ? (
          <button
            className="ls-fold"
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${n.name}`}
            onClick={() => onOpen(n.id)}
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        ) : (
          <span className="ls-fold" />
        )}
        <label>
          <input
            type="checkbox"
            checked={state === 'on'}
            ref={(el) => {
              if (el) el.indeterminate = state === 'some'
            }}
            onChange={() => onPick(n)}
          />
          {n.kind === 'folder' && <Folder size={14} />}
          <span className="ls-name">{n.name}</span>
        </label>
        <span className="ls-kind">{n.kind}</span>
      </div>
      {expanded &&
        n.children.map((c) => (
          <Node
            key={c.id}
            n={c}
            depth={depth + 1}
            scope={scope}
            open={open}
            onOpen={onOpen}
            onPick={onPick}
          />
        ))}
    </>
  )
}
