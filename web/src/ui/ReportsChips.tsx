import { useState } from 'react'
import { Popover } from './Popover'
import { Calendar, Check, Layers } from './icons'
import {
  LEVEL1,
  LEVEL2,
  levelLabel,
  withLevels,
  type CardConfig,
  type Level,
} from '../lib/reportCards'
import {
  PRESETS,
  dayKey,
  parseDay,
  rangeText,
  specLabel,
  specRange,
  type DateSpec,
  type Unit,
} from '../lib/reportRange'

interface DateProps {
  spec: DateSpec
  now: number
  onChange: (s: DateSpec) => void
}

/** Date chip: presets, a rolling period and an explicit range, as in ClickUp. */
export function DateChip({ spec, now, onChange }: DateProps) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<'rolling' | 'range' | null>(null)
  const current = specRange(spec, now)
  const [n, setN] = useState(spec.kind === 'rolling' ? spec.n : 30)
  const [unit, setUnit] = useState<Unit>(spec.kind === 'rolling' ? spec.unit : 'day')
  const [from, setFrom] = useState(dayKey(current.from))
  const [to, setTo] = useState(dayKey(current.to - 1))
  const pick = (s: DateSpec) => {
    onChange(s)
    setOpen(false)
    setForm(null)
  }
  const isLast30 = spec.kind === 'rolling' && spec.n === 30 && spec.unit === 'day'
  const rangeOk = parseDay(from) !== null && parseDay(to) !== null
  return (
    <span className="rc-anchor">
      <button
        className="rc-chip"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        <Calendar size={12} />
        <span>{specLabel(spec)}</span>
        {spec.kind !== 'preset' && <span className="rc-dates">{rangeText(current)}</span>}
      </button>
      {open && (
        <Popover label="Date range" className="rc-pop" onClose={() => setOpen(false)}>
          {PRESETS.map((p) => (
            <button
              key={p.preset}
              className="pop-row"
              onClick={() => pick({ kind: 'preset', preset: p.preset })}
            >
              <span className="grow">{p.label}</span>
              {spec.kind === 'preset' && spec.preset === p.preset && <Check size={14} />}
            </button>
          ))}
          <button className="pop-row" onClick={() => pick({ kind: 'rolling', n: 30, unit: 'day' })}>
            <span className="grow">Last 30 days</span>
            {isLast30 && <Check size={14} />}
          </button>
          <button
            className="pop-row"
            aria-expanded={form === 'rolling'}
            onClick={() => setForm(form === 'rolling' ? null : 'rolling')}
          >
            <span className="grow">Rolling period...</span>
            {spec.kind === 'rolling' && !isLast30 && <Check size={14} />}
          </button>
          {form === 'rolling' && (
            <div className="rc-form">
              <input
                type="number"
                min={0}
                aria-label="Number"
                value={n}
                onChange={(e) => setN(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
              />
              <select
                aria-label="Unit"
                value={unit}
                onChange={(e) => setUnit(e.target.value as Unit)}
              >
                <option value="day">days back</option>
                <option value="week">weeks back</option>
                <option value="month">months back</option>
              </select>
              <button className="btn primary" onClick={() => pick({ kind: 'rolling', n, unit })}>
                Apply
              </button>
            </div>
          )}
          <button
            className="pop-row"
            aria-expanded={form === 'range'}
            onClick={() => setForm(form === 'range' ? null : 'range')}
          >
            <span className="grow">Range...</span>
            {spec.kind === 'range' && <Check size={14} />}
          </button>
          {form === 'range' && (
            <div className="rc-form">
              <input
                type="date"
                aria-label="From"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
              <input
                type="date"
                aria-label="To"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
              <button
                className="btn primary"
                disabled={!rangeOk}
                onClick={() => pick({ kind: 'range', from, to })}
              >
                Apply
              </button>
            </div>
          )}
        </Popover>
      )}
    </span>
  )
}

interface GroupProps {
  config: CardConfig
  onChange: (c: CardConfig) => void
}

/** Group menu: grouping, the further level and the optional planned column. */
export function GroupChip({ config, onChange }: GroupProps) {
  const [open, setOpen] = useState(false)
  const [l1, l2] = config.levels
  const row = (label: string, on: boolean, click: () => void, disabled = false) => (
    <button
      key={label}
      className="pop-row"
      role="menuitemradio"
      aria-checked={on}
      disabled={disabled}
      onClick={click}
    >
      <span className="grow">{label}</span>
      {on && <Check size={14} />}
    </button>
  )
  const set = (a: Level, b: Level) => onChange(withLevels(config, a, b))
  return (
    <span className="rc-anchor">
      <button
        className="rc-chip icon"
        aria-label="Grouping"
        title="Grouping"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        <Layers size={14} />
      </button>
      {open && (
        <Popover label="Grouping" className="rc-pop right" onClose={() => setOpen(false)}>
          <div className="pop-title">Grouping</div>
          {LEVEL1.map((l) => row(levelLabel(l), l === l1, () => set(l, l2)))}
          <div className="pop-title">2nd level</div>
          {LEVEL2.map((l) => row(levelLabel(l), l === l2, () => set(l1, l), l1 === 'task'))}
          <div className="pop-title">Columns</div>
          <button
            className="pop-row"
            role="menuitemcheckbox"
            aria-checked={config.planned}
            onClick={() => onChange({ ...config, planned: !config.planned })}
          >
            <span className="grow">Planned</span>
            {config.planned && <Check size={14} />}
          </button>
        </Popover>
      )}
    </span>
  )
}
