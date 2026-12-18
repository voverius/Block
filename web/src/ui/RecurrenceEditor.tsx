import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { parseTimeOfDay } from '../lib/duration'
import { formatDuration, fromDateInput, pad2, toDateInput } from '../lib/format'
import {
  DEFAULT_RULE,
  describeRule,
  type RecurEnd,
  type RecurrenceRule,
  type RecurUnit,
} from '../lib/recurrence'
import { Trash2 } from './icons'

const WEEKDAY_CHIPS: [number, string][] = [
  [1, 'M'],
  [2, 'T'],
  [3, 'W'],
  [4, 'T'],
  [5, 'F'],
  [6, 'S'],
  [0, 'S'],
]
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** "Days after" is a day unit counted from completion; the others follow the schedule. */
type UnitChoice = RecurUnit | 'days_after'
const UNIT_LABELS: [UnitChoice, string][] = [
  ['day', 'Days'],
  ['week', 'Weeks'],
  ['month', 'Months'],
  ['quarter', 'Quarters'],
  ['year', 'Years'],
  ['days_after', 'Days after'],
]

const timeText = (min: number | null) =>
  min === null ? '' : `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`

/** Dates > "Set Recurring": the recurrence rule of one task (ClickUp "Recur task"). */
export function RecurrenceEditor({ itemId, onDone }: { itemId: string; onDone?: () => void }) {
  const item = useLiveQuery(() => db.items.get(itemId), [itemId])
  const current = useLiveQuery(() => tracking.recurrenceOf(itemId), [itemId])
  const [rule, setRule] = useState<RecurrenceRule>(DEFAULT_RULE)
  const [loaded, setLoaded] = useState(false)
  const [more, setMore] = useState(false)
  const [timeInput, setTimeInput] = useState('')

  useEffect(() => {
    if (loaded || (current === undefined && item === undefined)) return
    if (current) {
      const r = tracking.readRule(current)
      setRule(r)
      setTimeInput(timeText(r.timeMin))
      setMore(r.trigger === 'complete' || r.action === 'create' || r.end.kind !== 'never')
    } else if (item) {
      const d = new Date(item.start_at ?? item.due_at ?? Date.now())
      setRule({ ...DEFAULT_RULE, unit: 'week', weekdays: [d.getDay()] })
    }
    setLoaded(true)
  }, [current, item, loaded])

  const day = new Date(item?.start_at ?? item?.due_at ?? Date.now())
  const presets: [string, Partial<RecurrenceRule>][] = [
    ['Daily', { every: 1, unit: 'day', weekdays: [], trigger: 'schedule' }],
    ['Weekdays', { every: 1, unit: 'week', weekdays: [1, 2, 3, 4, 5], trigger: 'schedule' }],
    ['Weekly', { every: 1, unit: 'week', weekdays: [day.getDay()], trigger: 'schedule' }],
    ['Monthly', { every: 1, unit: 'month', weekdays: [], trigger: 'schedule' }],
    [
      'Weekly after completion',
      {
        every: 1,
        unit: 'week',
        weekdays: [day.getDay()],
        trigger: 'complete',
        action: 'reopen',
        reopenStatus: 'todo',
        timeMin: day.getHours() * 60 + day.getMinutes(),
      },
    ],
  ]
  const set = (p: Partial<RecurrenceRule>) => setRule((r) => ({ ...r, ...p }))
  const unitChoice: UnitChoice =
    rule.trigger === 'complete' && rule.unit === 'day' ? 'days_after' : rule.unit
  const setUnit = (u: UnitChoice) => {
    if (u === 'days_after') set({ unit: 'day', trigger: 'complete', weekdays: [] })
    else set({ unit: u, weekdays: u === 'week' ? rule.weekdays : [] })
  }
  const toggleDay = (d: number) =>
    set({
      weekdays: rule.weekdays.includes(d)
        ? rule.weekdays.filter((x) => x !== d)
        : [...rule.weekdays, d],
    })
  const setEnd = (end: RecurEnd) => set({ end })
  const commitTime = () => {
    const min = parseTimeOfDay(timeInput)
    set({ timeMin: timeInput.trim() === '' ? null : min })
    if (min !== null) setTimeInput(timeText(min))
  }

  const save = async () => {
    await tracking.setRecurrence(itemId, rule)
    onDone?.()
  }

  return (
    <form
      className="rec"
      aria-label="Recur task"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="rec-row">
        <strong>Recur task</strong>
        <span className="spacer" />
        {current && (
          <button
            type="button"
            className="icon-btn red"
            aria-label="Remove recurrence"
            onClick={() => void tracking.clearRecurrence(itemId).then(() => onDone?.())}
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
      <div className="rem-presets" aria-label="Presets">
        {presets.map(([label, p]) => (
          <button
            key={label}
            type="button"
            className="btn"
            onClick={() => {
              setRule({ ...rule, ...p })
              setTimeInput(timeText(p.timeMin ?? rule.timeMin))
              if (p.trigger === 'complete') setMore(true)
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="rec-row">
        Every
        <input
          type="number"
          min={1}
          max={999}
          aria-label="Every"
          value={rule.every}
          onChange={(e) => set({ every: Math.max(1, Number(e.target.value) || 1) })}
        />
        <select
          aria-label="Unit"
          value={unitChoice}
          onChange={(e) => setUnit(e.target.value as UnitChoice)}
        >
          {UNIT_LABELS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      {rule.unit === 'week' && (
        <div className="rec-row">
          On
          <div className="rec-days" role="group" aria-label="Days of the week">
            {WEEKDAY_CHIPS.map(([d, l]) => (
              <button
                key={d}
                type="button"
                aria-label={WEEKDAY_NAMES[d]}
                aria-pressed={rule.weekdays.includes(d)}
                className={rule.weekdays.includes(d) ? 'on' : ''}
                onClick={() => toggleDay(d)}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="rec-row">
        at
        <input
          list="rec-times"
          size={6}
          aria-label="Time"
          placeholder="same time"
          value={timeInput}
          onChange={(e) => setTimeInput(e.target.value)}
          onBlur={commitTime}
        />
        <datalist id="rec-times">
          {Array.from({ length: 48 }, (_, i) => timeText(i * 30)).map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </div>
      <p className="rec-sum" aria-live="polite">
        {describeRule(rule)}
      </p>
      <button type="button" className="btn" aria-expanded={more} onClick={() => setMore(!more)}>
        + More
      </button>
      {more && (
        <div className="rec">
          <label className="rec-row">
            Recurs
            <select
              aria-label="When it recurs"
              value={rule.trigger}
              onChange={(e) => set({ trigger: e.target.value as RecurrenceRule['trigger'] })}
            >
              <option value="schedule">On schedule</option>
              <option value="complete">After this task is completed</option>
            </select>
          </label>
          <label className="rec-row">
            When it recurs
            <select
              aria-label="Action"
              value={rule.action}
              onChange={(e) => set({ action: e.target.value as RecurrenceRule['action'] })}
            >
              <option value="reopen">Reopen the task</option>
              <option value="create">Create a new task</option>
            </select>
          </label>
          {rule.action === 'reopen' && (
            <label className="rec-row">
              Reopen as
              <select
                aria-label="Reopen as"
                value={rule.reopenStatus}
                onChange={(e) =>
                  set({ reopenStatus: e.target.value as RecurrenceRule['reopenStatus'] })
                }
              >
                <option value="todo">To do</option>
                <option value="in_progress">In progress</option>
              </select>
            </label>
          )}
          <label className="rec-row">
            Ends
            <select
              aria-label="End"
              value={rule.end.kind}
              onChange={(e) => {
                const k = e.target.value
                setEnd(
                  k === 'date'
                    ? { kind: 'date', at: Date.now() + 30 * 86_400_000 }
                    : k === 'count'
                      ? { kind: 'count', n: 10 }
                      : { kind: 'never' },
                )
              }}
            >
              <option value="never">Never</option>
              <option value="date">On a date</option>
              <option value="count">After a number of times</option>
            </select>
            {rule.end.kind === 'date' && (
              <input
                type="date"
                aria-label="End date"
                value={toDateInput(rule.end.at)}
                onChange={(e) => {
                  const at = fromDateInput(e.target.value)
                  if (at !== null) setEnd({ kind: 'date', at: at + 86_399_000 })
                }}
              />
            )}
            {rule.end.kind === 'count' && (
              <input
                type="number"
                min={1}
                aria-label="Times"
                value={rule.end.n}
                onChange={(e) =>
                  setEnd({ kind: 'count', n: Math.max(1, Number(e.target.value) || 1) })
                }
              />
            )}
          </label>
          <label className="rec-row">
            <input
              type="checkbox"
              checked={rule.skipWeekends}
              onChange={(e) => set({ skipWeekends: e.target.checked })}
            />
            Skip weekends
          </label>
        </div>
      )}
      {item && item.time_estimate_ms !== null && (
        <span className="muted small">
          Estimate {formatDuration(item.time_estimate_ms)} is kept.
        </span>
      )}
      <div className="rec-row">
        <button type="button" className="btn" onClick={() => onDone?.()}>
          Cancel
        </button>
        <span className="spacer" />
        <button type="submit" className="btn primary">
          Save
        </button>
      </div>
    </form>
  )
}

export default RecurrenceEditor
