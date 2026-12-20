import { useState } from 'react'
import { useSettings } from '../data/settings'
import { periodKey, wholeYear, yearSpec } from '../lib/reportCards'
import { dayKey, type DateSpec, type Preset } from '../lib/reportRange'
import { Button, DateInput, Select } from './controls'
import { Check } from './icons'

const CHOICES: { preset: Preset; label: string }[] = [
  { preset: 'week', label: 'This week' },
  { preset: 'lastWeek', label: 'Last week' },
  { preset: 'month', label: 'This month' },
  { preset: 'lastMonth', label: 'Last month' },
  { preset: 'year', label: 'This year' },
  { preset: 'lastYear', label: 'Last year' },
]

/**
 * The period list of `Add period` and `Change period…`: presets, a specific year or a custom
 * range. Periods already on the dashboard are marked and cannot be added twice.
 */
export function PeriodPicker({
  current,
  taken,
  rangeKey,
  years,
  now,
  onPick,
}: {
  /** The period being changed (Change period…), marked with a check. */
  current?: DateSpec
  /** Keys of the periods already shown. */
  taken: Set<string>
  /** The resolved range of a period: two periods covering the same days are one period. */
  rangeKey: (s: DateSpec) => string
  /** Years offered for "A specific year", newest first. */
  years: number[]
  now: number
  onPick: (spec: DateSpec) => void
}) {
  const settings = useSettings()
  const today = dayKey(now, settings.timeZone)
  const currentKey = current ? periodKey(current) : null
  const currentRange = current ? rangeKey(current) : null
  const currentYear = current ? wholeYear(current) : null
  const freeYear = years.find((y) => !taken.has(rangeKey(yearSpec(y))))
  const [year, setYear] = useState(String(currentYear ?? freeYear ?? years[0]))
  const range = current?.kind === 'range' && currentYear === null ? current : null
  const [from, setFrom] = useState<string | null>(range?.from ?? `${today.slice(0, 8)}01`)
  const [to, setTo] = useState<string | null>(range?.to ?? today)
  const blocked = (s: DateSpec) => taken.has(rangeKey(s)) && rangeKey(s) !== currentRange
  const hint = (s: DateSpec) => (blocked(s) ? 'Already on the dashboard' : undefined)
  const yearPick = yearSpec(Number(year))
  const rangePick: DateSpec | null = from && to && from <= to ? { kind: 'range', from, to } : null

  return (
    <div className="rp-periods">
      <div className="rp-presets" role="group" aria-label="Periods">
        {CHOICES.map((c) => {
          const spec: DateSpec = { kind: 'preset', preset: c.preset }
          const on = periodKey(spec) === currentKey
          return (
            <button
              key={c.preset}
              type="button"
              className={`rp-choice${on ? ' on' : ''}`}
              disabled={blocked(spec)}
              title={hint(spec)}
              aria-pressed={on}
              onClick={() => onPick(spec)}
            >
              <span>{c.label}</span>
              {(on || blocked(spec)) && <Check size={14} aria-hidden />}
            </button>
          )
        })}
      </div>
      <div className="rp-prow">
        <Select
          label="A specific year"
          value={year}
          options={years.map((y) => ({ value: String(y), label: String(y) }))}
          onChange={setYear}
        />
        <Button
          disabled={blocked(yearPick)}
          title={hint(yearPick)}
          onClick={() => onPick(yearPick)}
        >
          Use year
        </Button>
      </div>
      <div className="rp-prow">
        <DateInput label="From" value={from} onChange={setFrom} />
        <DateInput label="To" value={to} onChange={setTo} />
        <Button
          disabled={!rangePick || blocked(rangePick)}
          title={rangePick ? hint(rangePick) : undefined}
          onClick={() => rangePick && onPick(rangePick)}
        >
          Use range
        </Button>
      </div>
    </div>
  )
}
