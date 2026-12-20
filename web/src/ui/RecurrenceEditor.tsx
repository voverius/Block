import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { formatDuration } from '../lib/format'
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
import { wall, zoneDayKey, zoneMsOfDay } from '../lib/zone'
import { useSettings } from '../data/settings'
import { Button, DateInput, IconButton, Select, TimeInput, showToast, timeText } from './controls'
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

const WEEKEND_OPTIONS: { value: NonNullable<RecurrenceRule['weekend']>; label: string }[] = [
  { value: 'keep', label: 'Keep it as is' },
  { value: 'friday', label: 'Move it to Friday' },
  { value: 'monday', label: 'Move it to Monday' },
]
const TRIGGER_OPTIONS: { value: RecurrenceRule['trigger']; label: string }[] = [
  { value: 'schedule', label: 'On schedule' },
  { value: 'complete', label: 'After this task is completed' },
]
const ACTION_OPTIONS: { value: RecurrenceRule['action']; label: string }[] = [
  { value: 'reopen', label: 'Reopen the task' },
  { value: 'create', label: 'Create a new task' },
]
const REOPEN_OPTIONS: { value: RecurrenceRule['reopenStatus']; label: string }[] = [
  { value: 'todo', label: 'To do' },
  { value: 'in_progress', label: 'In progress' },
]
const END_OPTIONS: { value: RecurEnd['kind']; label: string }[] = [
  { value: 'never', label: 'Never' },
  { value: 'date', label: 'On a date' },
  { value: 'count', label: 'After a number of times' },
]

/** Dates > "Set Recurring": the recurrence rule of one task (ClickUp "Recur task"). */
export function RecurrenceEditor({ itemId, onDone }: { itemId: string; onDone?: () => void }) {
  const item = useLiveQuery(() => db.items.get(itemId), [itemId])
  const current = useLiveQuery(() => tracking.recurrenceOf(itemId), [itemId])
  const [rule, setRule] = useState<RecurrenceRule>(DEFAULT_RULE)
  const [loaded, setLoaded] = useState(false)
  const [more, setMore] = useState(false)

  useEffect(() => {
    if (loaded || (current === undefined && item === undefined)) return
    if (current) {
      const r = tracking.readRule(current)
      setRule(r)
      setMore(r.end.kind !== 'never' || r.skipWeekends)
    } else if (item) {
      const d = wall(item.start_at ?? item.due_at ?? Date.now())
      setRule({ ...DEFAULT_RULE, unit: 'week', weekdays: [d.wd] })
    }
    setLoaded(true)
  }, [current, item, loaded])

  const day = new Date(item?.start_at ?? item?.due_at ?? Date.now())
  const wd = wall(day.getTime()).wd
  // Without a time of its own the series keeps the task's: say which, and use it in the summary.
  const taskMin =
    item?.start_at != null ? wall(item.start_at).h * 60 + wall(item.start_at).min : null
  const effective: RecurrenceRule =
    rule.timeMin === null && rule.trigger === 'schedule' ? { ...rule, timeMin: taskMin } : rule
  const { timeFormat } = useSettings()
  const presets: [string, Partial<RecurrenceRule>][] = [
    ['Daily', { every: 1, unit: 'day', weekdays: [], trigger: 'schedule' }],
    ['Weekdays', { every: 1, unit: 'week', weekdays: [1, 2, 3, 4, 5], trigger: 'schedule' }],
    ['Weekly', { every: 1, unit: 'week', weekdays: [wd], trigger: 'schedule' }],
    ['Monthly', { every: 1, unit: 'month', weekdays: [], trigger: 'schedule' }],
    [
      'Weekly after completion',
      {
        every: 1,
        unit: 'week',
        weekdays: [wd],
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

  const save = async () => {
    const before = current ? tracking.readRule(current) : null
    await tracking.setRecurrence(itemId, rule)
    onDone?.()
    showToast({
      text: describeRule(effective, item?.start_at ?? item?.due_at ?? undefined).replace(/\.$/, ''),
      action: {
        label: 'Undo',
        run: () =>
          before
            ? tracking.setRecurrence(itemId, before)
            : tracking.clearRecurrence(itemId, { keepPattern: true }),
      },
    })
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
          <IconButton
            label="Remove recurrence"
            icon={<Trash2 size={14} />}
            onClick={() => void tracking.clearRecurrence(itemId).then(() => onDone?.())}
          />
        )}
      </div>
      <div className="rem-presets" aria-label="Presets">
        {presets.map(([label, p]) => (
          <Button
            key={label}
            type="button"
            onClick={() => {
              setRule({ ...rule, ...p })
              if (p.trigger === 'complete') setMore(true)
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      <div className="rec-row rec-field">
        Every
        <div className="rec-pair">
          <input
            type="number"
            className="ui-input rec-num"
            min={1}
            max={999}
            aria-label="Every"
            value={rule.every}
            onChange={(e) => set({ every: Math.max(1, Number(e.target.value) || 1) })}
          />
          <Select
            label="Unit"
            hideLabel
            value={unitChoice}
            options={UNIT_LABELS.map(([value, label]) => ({ value, label }))}
            onChange={(v) => setUnit(v as UnitChoice)}
          />
        </div>
      </div>
      {rule.unit === 'week' && (
        <div className="rec-row rec-field">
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
          <div className="rec-row rec-field">
            On
            <Select
              label="Day of the month"
              hideLabel
              value={rule.monthDay ?? 'date'}
              options={monthChoices(day).map(([value, label]) => ({ value, label }))}
              onChange={(v) => set({ monthDay: v as MonthDay })}
            />
          </div>
          <div className="rec-row rec-field">
            On a weekend
            <Select
              label="If the date would land on a weekend"
              hideLabel
              value={rule.weekend ?? 'keep'}
              options={WEEKEND_OPTIONS}
              onChange={(v) => set({ weekend: v })}
            />
          </div>
        </>
      )}
      <div className="rec-row rec-field">
        at
        <div className="rec-stack">
          <TimeInput
            label="Time"
            hideLabel
            optional
            value={rule.timeMin}
            onChange={(timeMin) => set({ timeMin })}
          />
          {rule.timeMin === null && taskMin !== null && (
            <span className="rec-hint">Use task time: {timeText(taskMin, timeFormat)}</span>
          )}
        </div>
      </div>
      <div className="rec-row rec-field">
        Recurs
        <Select
          label="When it recurs"
          hideLabel
          value={rule.trigger}
          options={TRIGGER_OPTIONS}
          onChange={(trigger) => set({ trigger })}
        />
      </div>
      <div className="rec-row rec-field">
        Then
        <Select
          label="Action"
          hideLabel
          value={rule.action}
          options={ACTION_OPTIONS}
          onChange={(action) => set({ action })}
        />
      </div>
      {rule.action === 'reopen' && (
        <div className="rec-row rec-field">
          Reopen as
          <Select
            label="Reopen as"
            hideLabel
            value={rule.reopenStatus}
            options={REOPEN_OPTIONS}
            onChange={(reopenStatus) => set({ reopenStatus })}
          />
        </div>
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
        {describeRule(effective, item?.start_at ?? item?.due_at ?? undefined)}
      </p>
      <Button type="button" aria-expanded={more} onClick={() => setMore(!more)}>
        + More
      </Button>
      {more && (
        <div className="rec">
          <div className="rec-row rec-field">
            Ends
            <Select
              label="End"
              hideLabel
              value={rule.end.kind}
              options={END_OPTIONS}
              onChange={(k) =>
                setEnd(
                  k === 'date'
                    ? { kind: 'date', at: Date.now() + 30 * 86_400_000 }
                    : k === 'count'
                      ? { kind: 'count', n: 10 }
                      : { kind: 'never' },
                )
              }
            />
            {rule.end.kind === 'date' && (
              <DateInput
                label="End date"
                hideLabel
                value={zoneDayKey(rule.end.at)}
                onChange={(d) => {
                  const at = d === null ? null : zoneMsOfDay(d)
                  if (at !== null) setEnd({ kind: 'date', at: at + 86_399_000 })
                }}
              />
            )}
            {rule.end.kind === 'count' && (
              <input
                className="ui-input rec-num"
                type="number"
                min={1}
                aria-label="Times"
                value={rule.end.n}
                onChange={(e) =>
                  setEnd({ kind: 'count', n: Math.max(1, Number(e.target.value) || 1) })
                }
              />
            )}
          </div>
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
        <Button type="button" onClick={() => onDone?.()}>
          Cancel
        </Button>
        <span className="spacer" />
        <Button type="submit" variant="primary">
          Save
        </Button>
      </div>
    </form>
  )
}

export default RecurrenceEditor
