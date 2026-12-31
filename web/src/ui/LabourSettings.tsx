import { useTable } from '../lib/sharedLive'
import { useMemo, useState } from 'react'
import { useContainers } from '../app'
import { budget } from '../data/budget'
import {
  RATE_KEY,
  SCOPE_KEY,
  checkState,
  dayIn,
  isDay,
  parseMoney,
  parseRates,
  parseScope,
  rateAt,
  scopeContainers,
  scopeRoots,
  scopeSummary,
  scopeTree,
  toggleScope,
  type Rate,
  type ScopeNode,
} from '../lib/budget'
import { formatMoneyExact } from '../lib/format'
import { dayText } from '../lib/settings'
import { useSettings } from '../data/settings'
import { ChevronDown, ChevronRight, Folder, Plus, Trash2 } from './icons'
import { Fold } from './SettingsParts'
import { Button, DateInput, IconButton, showToast } from './controls'

/** The rate in force now and, opened, all of them. */
export function RateFold() {
  const settings = useTable('budget_settings')
  const { timeZone } = useSettings()
  const now = rateAt(
    parseRates(settings.find((s) => s.id === RATE_KEY)),
    dayIn(Date.now(), timeZone),
  )
  return (
    <Fold title="Hourly rate" value={`${formatMoneyExact(now)}/h`}>
      <RateHistory />
    </Fold>
  )
}

/** Which lists count as labour and, opened, the tree to pick them from. */
export function ScopeFold() {
  const containers = useContainers()
  const settings = useTable('budget_settings')
  const tree = useMemo(() => scopeTree(containers), [containers])
  const scope = scopeContainers(containers, parseScope(settings.find((s) => s.id === SCOPE_KEY)))
  return (
    <Fold title="Labour scope" value={scopeSummary(tree, scope)}>
      <ScopePicker />
    </Fold>
  )
}

function RateHistory() {
  const settings = useTable('budget_settings')
  const rates = useMemo(() => parseRates(settings.find((s) => s.id === RATE_KEY)), [settings])
  const newest = [...rates].reverse()
  const { dateFormat } = useSettings()
  const [adding, setAdding] = useState(false)
  return (
    <div className="ls-block">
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
              <IconButton
                label={`Remove rate from ${dayText(r.valid_from, dateFormat)}`}
                icon={<Trash2 size={14} />}
                onClick={() => {
                  const before = rates
                  void budget.saveRates(rates.filter((x) => x !== r)).then(() =>
                    showToast({
                      text: `Removed ${formatMoneyExact(r.rate)}/h from ${dayText(r.valid_from, dateFormat)}`,
                      action: { label: 'Undo', run: () => void budget.saveRates(before) },
                    }),
                  )
                }}
              />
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
  const { timeZone } = useSettings()
  const [from, setFrom] = useState<string | null>(() => dayIn(Date.now(), timeZone))
  const [rate, setRate] = useState('')
  const cents = parseMoney(rate)
  const bad = rate !== '' && (cents === null || cents <= 0)
  const valid = from !== null && isDay(from) && cents !== null && cents > 0
  const replaces = from !== null && rates.some((r) => r.valid_from === from)

  async function save() {
    if (!valid || cents === null || from === null) return
    const rest = rates.filter((r) => r.valid_from !== from)
    await budget.saveRates([...rest, { valid_from: from, rate: cents }])
    onDone()
  }
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && valid) {
      e.preventDefault()
      void save()
    } else if (e.key === 'Escape' && !(e.target as HTMLElement).closest('[data-keeps-escape]')) {
      e.stopPropagation()
      onDone()
    }
  }
  return (
    <div className="ls-row ls-edit" role="row" onKeyDown={keys}>
      <DateInput label="Effective from" hideLabel value={from} onChange={setFrom} />
      <input
        className="ui-input num"
        aria-label="New hourly rate in euro"
        aria-invalid={bad}
        placeholder="EUR/h"
        inputMode="decimal"
        autoFocus
        value={rate}
        onChange={(e) => setRate(e.target.value)}
      />
      <span className="ls-btns">
        <Button variant="primary" disabled={!valid} onClick={() => void save()}>
          Save
        </Button>
        <Button onClick={onDone}>Cancel</Button>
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
  const settings = useTable('budget_settings')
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
      <p className="ls-hint">Time tracked on tasks in the ticked lists counts as labour.</p>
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
