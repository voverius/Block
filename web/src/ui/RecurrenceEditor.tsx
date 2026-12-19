import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { parseTimeOfDay } from '../lib/duration'
import { formatDuration, fromDateInput, pad2, toDateInput } from '../lib/format'
import {
  DEFAULT_COPY,
  DEFAULT_RULE,
  describeRule,
  type CopyOptions,
  type MonthDay,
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

/** ClickUp's "Include in new task" options that Block keeps. */
const COPY_LABELS: [keyof CopyOptions, string][] = [
  ['description', 'Description'],
  ['subtasks', 'Subtasks'],
  ['remapSubtaskDates', 'Remap subtask dates'],
  ['checklists', 'Checklists'],
  ['keepChecked', 'Keep checked items'],
  ['fields', 'Custom fields'],
  ['relationships', 'Relationships'],
  ['attachments', 'Attachments'],
]

const ORD = ['first', 'second', 'third', 'fourth', 'last']
const nth = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`

/** The monthly "On" choices for a series starting on `d`, as ClickUp words them. */
const monthChoices = (d: Date): [MonthDay, string][] => [
  ['date', `the ${nth(d.getDate())}`],
  [
    'weekday',
    `the ${ORD[Math.min(4, Math.ceil(d.getDate() / 7) - 1)]} ${WEEKDAY_NAMES[d.getDay()]}`,
  ],
  ['first', 'the first day'],
  ['last', 'the last day'],
  ['first_business', 'the first business day'],
  ['last_business', 'the last business day'],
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
      setMore(r.end.kind !== 'never' || r.skipWeekends)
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
        timeMin: null,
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
      {rule.unit !== 'day' && rule.unit !== 'week' && (
        <>
          <label className="rec-row">
            On
            <select
              aria-label="Day of the month"
              value={rule.monthDay ?? 'date'}
              onChange={(e) => set({ monthDay: e.target.value as MonthDay })}
            >
              {monthChoices(day).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="rec-row">
            On a weekend
            <select
              aria-label="If the date would land on a weekend"
              value={rule.weekend ?? 'keep'}
              onChange={(e) => set({ weekend: e.target.value as RecurrenceRule['weekend'] })}
            >
              <option value="keep">Keep it as is</option>
              <option value="friday">Move it to Friday</option>
              <option value="monday">Move it to Monday</option>
            </select>
          </label>
        </>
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
        Then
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
      {rule.action === 'create' && (
        <fieldset className="rec-copy">
          <legend>Include in new task</legend>
          {COPY_LABELS.map(([k, l]) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={(rule.copy ?? DEFAULT_COPY)[k]}
                onChange={(e) =>
                  set({ copy: { ...(rule.copy ?? DEFAULT_COPY), [k]: e.target.checked } })
                }
              />
              {l}
            </label>
          ))}
        </fieldset>
      )}
      <p className="rec-sum" aria-live="polite">
        {describeRule(rule, item?.start_at ?? item?.due_at ?? undefined)}
      </p>
      <button type="button" className="btn" aria-expanded={more} onClick={() => setMore(!more)}>
        + More
      </button>
      {more && (
        <div className="rec">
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
