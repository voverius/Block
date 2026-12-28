import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import {
  DEFAULT_COPY,
  DEFAULT_RULE,
  describeRule,
  ordinal,
  primaryDate,
  ruleTime,
  summaryDate,
  upcoming,
  type CopyOptions,
  type MonthDay,
  type RecurEnd,
  type RecurrenceRule,
  type RecurTrigger,
  type RecurUnit,
} from '../lib/recurrence'
import type { TimeFormat } from '../lib/settings'
import type { Item, Recurrence } from '../lib/types'
import { wall, zoneDayKey, zoneMsOfDay } from '../lib/zone'
import {
  Button,
  DateInput,
  Dialog,
  IconButton,
  Menu,
  Select,
  TimeInput,
  showToast,
} from './controls'
import { Ellipsis, Plus, Repeat, SlidersHorizontal, Trash2 } from './icons'

/**
 * ClickUp's "Recur task" panel (clickup-ref 1e, clickup-behaviour 5-9), shown in the Dates
 * picker in place of the quick dates: Every N unit, On (weekdays or the day of the month), at,
 * then the rows `+ More` adds (When, Then, Ends, Skip weekends). Edits are a draft until Save;
 * Cancel discards them all. The previews use the same calculation as saving.
 */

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

const UNITS: { value: RecurUnit; label: string }[] = [
  { value: 'day', label: 'days' },
  { value: 'week', label: 'weeks' },
  { value: 'month', label: 'months' },
  { value: 'quarter', label: 'quarters' },
  { value: 'year', label: 'years' },
  { value: 'days_after', label: 'days after' },
]
const WHEN: { value: RecurTrigger; label: string }[] = [
  { value: 'complete', label: 'Task is complete' },
  { value: 'done', label: 'Task is done' },
  { value: 'schedule', label: 'On a schedule' },
]
const REOPEN: { value: RecurrenceRule['reopenStatus']; label: string }[] = [
  { value: 'todo', label: 'reopen as “to do”' },
  { value: 'in_progress', label: 'reopen as “in progress”' },
]
const ENDS: { value: RecurEnd['kind']; label: string }[] = [
  { value: 'never', label: 'never' },
  { value: 'count', label: 'after number of repeats' },
  { value: 'date', label: 'on a date' },
]
const WEEKEND: { value: NonNullable<RecurrenceRule['weekend']>; label: string }[] = [
  { value: 'keep', label: 'keep it as is' },
  { value: 'friday', label: 'move to Friday before' },
  { value: 'monday', label: 'move to Monday after' },
]
const ORD = ['first', 'second', 'third', 'fourth', 'last']

/** The monthly "On" choices for a date, as ClickUp words them. */
const monthChoices = (ms: number): { value: MonthDay; label: string }[] => {
  const d = wall(ms)
  return [
    { value: 'date', label: `the ${ordinal(d.d)}` },
    {
      value: 'weekday',
      label: `the ${ORD[Math.min(4, Math.ceil(d.d / 7) - 1)]} ${WEEKDAY_NAMES[d.wd]}`,
    },
    { value: 'first', label: 'the first day' },
    { value: 'last', label: 'the last day' },
    { value: 'first_business', label: 'the first business day' },
    { value: 'last_business', label: 'the last business day' },
  ]
}

/** ClickUp's "Include in new task" options Block has data for, in its two columns. */
const COPY_LABELS: [keyof CopyOptions, string][] = [
  ['description', 'Description'],
  ['subtasks', 'Subtasks'],
  ['remapSubtaskDates', 'Remap subtask dates'],
  ['checklists', 'Checklists'],
  ['keepChecked', 'Keep checked items'],
  ['fields', 'Custom fields'],
  ['relationships', 'Relationships'],
  ['attachments', 'Attachments'],
  ['tags', 'Tags'],
]

/** A task's recurrence as the picker reads it, live. */
export interface RecurState {
  item: Item | undefined
  row: Recurrence | undefined
  rule: RecurrenceRule | null
}

export function useRecurState(itemId: string): RecurState {
  const item = useLiveQuery(() => db.items.get(itemId), [itemId])
  const row = useLiveQuery(() => tracking.recurrenceOf(itemId), [itemId])
  return { item, row, rule: row ? tracking.readRule(row) : null }
}

/** A new rule for a task: every week on its weekday, like ClickUp preselects. */
export function newRule(item: Item | undefined, now: number): RecurrenceRule {
  const at = item ? (primaryDate(item) ?? now) : now
  return { ...DEFAULT_RULE, unit: 'week', weekdays: [wall(at).wd], copy: { ...DEFAULT_COPY } }
}

/**
 * The dates a rule gives the task from now on (hatched in the calendar, the overview, the
 * "Skip" date). A draft starts from the task's date as Save would; a saved rule from its own.
 */
export function previews(
  rule: RecurrenceRule,
  item: Item | undefined,
  row: Recurrence | undefined,
  now: number,
  draft: boolean,
  count = 12,
): number[] {
  if (!item) return []
  const p = primaryDate(item)
  return upcoming({
    rule,
    anchorAt: !draft && row ? row.anchor_at : (p ?? now),
    item: p === null ? { start_at: null, due_at: now } : item,
    now,
    generated: !draft && row ? row.generated : 0,
    count,
  })
}

/** ClickUp's summary sentence for the task, with its next due date. */
export function summaryOf(
  rule: RecurrenceRule,
  item: Item | undefined,
  next: number | undefined,
  anchorAt: number | undefined,
  format: TimeFormat,
): string {
  return describeRule(rule, {
    anchorAt,
    timeMin: item ? ruleTime(rule, item) : null,
    next: next ?? null,
    format,
  })
}

type Extra = 'when' | 'then' | 'ends' | 'weekends'

/** The rows a rule already uses beyond the defaults: they show without `+ More`. */
const usedRows = (r: RecurrenceRule): Extra[] => [
  ...(r.trigger !== 'complete' ? (['when'] as const) : []),
  ...(r.action === 'create' || r.reopenStatus !== 'todo' ? (['then'] as const) : []),
  ...(r.end.kind !== 'never' ? (['ends'] as const) : []),
  ...(r.skipWeekends ? (['weekends'] as const) : []),
]

/** The left column of the Recur task panel; `onRule` takes every draft change. */
export function RecurForm({
  rule,
  onRule,
  item,
  now,
  saved,
  onOverview,
  onSkip,
  onStop,
  onSync,
}: {
  rule: RecurrenceRule
  onRule: (r: RecurrenceRule) => void
  item: Item | undefined
  now: number
  /** The task already repeats: the overflow menu offers Skip, Stop and Sync. */
  saved: boolean
  onOverview: () => void
  onSkip: () => void
  onStop: () => void
  onSync: () => void
}) {
  const [shown, setShown] = useState<Extra[]>(() => usedRows(rule))
  const [moreOpen, setMoreOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [include, setInclude] = useState(false)
  const moreBtn = useRef<HTMLButtonElement>(null)
  const menuBtn = useRef<HTMLButtonElement>(null)
  const set = (p: Partial<RecurrenceRule>) => onRule({ ...rule, ...p })
  const show = (x: Extra) => setShown((s) => (s.includes(x) ? s : [...s, x]))
  const hide = (x: Extra, reset: Partial<RecurrenceRule>) => {
    setShown((s) => s.filter((y) => y !== x))
    set(reset)
  }
  const date = item ? (primaryDate(item) ?? now) : now
  const taskMin = item ? ruleTime({ ...rule, timeMin: null }, item) : 0
  const monthly = rule.unit === 'month' || rule.unit === 'quarter' || rule.unit === 'year'
  const more = [
    !shown.includes('when') && { label: 'Change when it recurs', onClick: () => show('when') },
    rule.action !== 'create' && {
      label: 'Create task',
      onClick: () => {
        set({ action: 'create' })
        show('then')
      },
    },
    !shown.includes('then') && { label: 'Reopen as…', onClick: () => show('then') },
    (rule.unit === 'day' || rule.unit === 'days_after') &&
      !shown.includes('weekends') && {
        label: 'Skip weekends',
        onClick: () => {
          set({ skipWeekends: true })
          show('weekends')
        },
      },
    !shown.includes('ends') && {
      label: 'Set an end',
      onClick: () => {
        set({ end: { kind: 'count', n: 1 } })
        show('ends')
      },
    },
  ].filter((x): x is { label: string; onClick: () => void } => !!x)
  const remove = (x: Extra, reset: Partial<RecurrenceRule>, what: string) => (
    <IconButton
      label={`Remove ${what}`}
      icon={<Trash2 size={14} />}
      onClick={() => hide(x, reset)}
    />
  )
  return (
    <div className="rec" aria-label="Recur task" role="group">
      <div className="rec-head">
        <strong>Recur task</strong>
        <IconButton
          ref={menuBtn}
          label="Recurrence options"
          icon={<Ellipsis size={16} />}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        />
        {menuOpen && (
          <Menu
            label="Recur task"
            anchor={menuBtn}
            onClose={() => setMenuOpen(false)}
            items={[
              ...(saved
                ? [
                    { label: 'Skip to next date', onClick: onSkip },
                    { label: 'Sync recurrence to due date', onClick: onSync },
                  ]
                : []),
              { label: 'Recurring task overview', onClick: onOverview },
              ...(saved
                ? [{ label: 'Stop repeating', onClick: onStop, danger: true, sep: true }]
                : []),
            ]}
          />
        )}
      </div>
      <div className="rec-line">
        <span className="rec-key">Every</span>
        <input
          type="number"
          className="ui-input rec-num"
          min={1}
          max={999}
          aria-label="Every"
          value={rule.every}
          onChange={(e) => set({ every: Math.max(1, Math.floor(Number(e.target.value)) || 1) })}
        />
        <Select
          label="Unit"
          hideLabel
          value={rule.unit}
          options={UNITS.map((u) => ({
            ...u,
            label: rule.every === 1 ? u.label.replace(/^(\w+?)s\b/, '$1') : u.label,
          }))}
          onChange={(unit) =>
            set({
              unit,
              weekdays:
                unit === 'week' ? (rule.weekdays.length ? rule.weekdays : [wall(date).wd]) : [],
              skipWeekends: unit === 'day' || unit === 'days_after' ? rule.skipWeekends : false,
            })
          }
        />
      </div>
      {rule.unit === 'week' && (
        <div className="rec-line">
          <span className="rec-key">On</span>
          <div className="rec-days" role="group" aria-label="Days of the week">
            {WEEKDAY_CHIPS.map(([d, l]) => {
              const on = rule.weekdays.includes(d)
              return (
                <button
                  key={d}
                  type="button"
                  aria-label={WEEKDAY_NAMES[d]}
                  aria-pressed={on}
                  className={on ? 'on' : ''}
                  onClick={() => {
                    const next = on ? rule.weekdays.filter((x) => x !== d) : [...rule.weekdays, d]
                    // At least one day stays on, like ClickUp.
                    if (next.length) set({ weekdays: next })
                  }}
                >
                  {l}
                </button>
              )
            })}
          </div>
        </div>
      )}
      {monthly && (
        <>
          <div className="rec-line">
            <span className="rec-key">On</span>
            <Select
              label="Day of the month"
              hideLabel
              value={rule.monthDay ?? 'date'}
              options={monthChoices(date)}
              onChange={(monthDay) => set({ monthDay })}
            />
          </div>
          <div className="rec-line">
            <span className="rec-key">Weekend</span>
            <Select
              label="If it falls on a weekend"
              hideLabel
              value={rule.weekend ?? 'keep'}
              options={WEEKEND}
              onChange={(weekend) => set({ weekend })}
            />
          </div>
        </>
      )}
      <div className="rec-line">
        <span className="rec-key">at</span>
        <TimeInput
          label="Time"
          hideLabel
          value={rule.timeMin ?? taskMin}
          // The task's own time stays "its own", so editing the task's time moves the repeats.
          onChange={(m) => set({ timeMin: m === null || m === taskMin ? null : m })}
        />
      </div>
      {shown.includes('when') && (
        <div className="rec-line">
          <span className="rec-key">When</span>
          <Select
            label="When it recurs"
            hideLabel
            value={rule.trigger}
            options={WHEN}
            onChange={(trigger) => set({ trigger })}
          />
          {remove('when', { trigger: 'complete' }, 'when it recurs')}
        </div>
      )}
      {shown.includes('then') && (
        <div className="rec-line">
          <span className="rec-key">Then</span>
          {rule.action === 'create' ? (
            <span className="rec-create">
              <span className="rec-then">create new task</span>
              <IconButton
                label="Include in new task"
                icon={<SlidersHorizontal size={14} />}
                onClick={() => setInclude(true)}
              />
            </span>
          ) : (
            <Select
              label="Reopen as"
              hideLabel
              value={rule.reopenStatus}
              options={REOPEN}
              onChange={(reopenStatus) => set({ reopenStatus })}
            />
          )}
          {remove('then', { action: 'reopen', reopenStatus: 'todo' }, 'then')}
        </div>
      )}
      {shown.includes('ends') && (
        <div className="rec-line rec-wrap">
          <span className="rec-key">Ends</span>
          <Select
            label="Ends"
            hideLabel
            value={rule.end.kind}
            options={ENDS}
            onChange={(k) =>
              set({
                end:
                  k === 'date'
                    ? {
                        kind: 'date',
                        at:
                          upcoming({
                            rule,
                            anchorAt: date,
                            item: item ?? { start_at: null, due_at: now },
                            now,
                            generated: 0,
                            count: 4,
                          }).at(-1) ?? now,
                      }
                    : k === 'count'
                      ? { kind: 'count', n: 1 }
                      : { kind: 'never' },
              })
            }
          />
          {rule.end.kind === 'count' && (
            <label className="rec-count">
              <input
                className="ui-input rec-num"
                type="number"
                min={1}
                aria-label="Number of repeats"
                value={rule.end.n}
                onChange={(e) =>
                  set({
                    end: { kind: 'count', n: Math.max(1, Math.floor(Number(e.target.value)) || 1) },
                  })
                }
              />
              more {rule.end.n === 1 ? 'time' : 'times'}
            </label>
          )}
          {rule.end.kind === 'date' && (
            <DateInput
              label="End date"
              hideLabel
              now={now}
              value={zoneDayKey(rule.end.at)}
              onChange={(d) => {
                const at = d === null ? null : zoneMsOfDay(d)
                if (at !== null) set({ end: { kind: 'date', at: at + 86_399_000 } })
              }}
            />
          )}
          {remove('ends', { end: { kind: 'never' } }, 'the end')}
        </div>
      )}
      {shown.includes('weekends') && (rule.unit === 'day' || rule.unit === 'days_after') && (
        <div className="rec-line">
          <span className="rec-key" />
          <span className="rec-then">Skip weekends</span>
          {remove('weekends', { skipWeekends: false }, 'skip weekends')}
        </div>
      )}
      {more.length > 0 && (
        <div className="rec-line">
          <Button
            ref={moreBtn}
            variant="ghost"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen(!moreOpen)}
          >
            <Plus size={14} /> More
          </Button>
          {moreOpen && (
            <Menu label="More" anchor={moreBtn} onClose={() => setMoreOpen(false)} items={more} />
          )}
        </div>
      )}
      {include && (
        <IncludeDialog
          value={rule.copy ?? DEFAULT_COPY}
          onClose={() => setInclude(false)}
          onSave={(copy) => {
            set({ copy })
            setInclude(false)
          }}
        />
      )}
    </div>
  )
}

/** ClickUp's "Include in new task" dialog: two columns of checkboxes, Cancel / Save. */
function IncludeDialog({
  value,
  onClose,
  onSave,
}: {
  value: CopyOptions
  onClose: () => void
  onSave: (c: CopyOptions) => void
}) {
  const [c, setC] = useState(value)
  const all = COPY_LABELS.every(([k]) => c[k])
  const dirty = COPY_LABELS.some(([k]) => c[k] !== value[k])
  return (
    <Dialog
      title="Include in new task"
      onClose={onClose}
      dirty={dirty}
      primary={{ label: 'Save', onSubmit: () => onSave(c) }}
      className="rec-include"
    >
      <label className="rec-include-all">
        <input
          type="checkbox"
          checked={all}
          onChange={(e) =>
            setC(
              Object.fromEntries(
                COPY_LABELS.map(([k]) => [k, e.target.checked]),
              ) as unknown as CopyOptions,
            )
          }
        />
        Include everything
      </label>
      <div className="rec-include-grid">
        {COPY_LABELS.map(([k, l]) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={c[k]}
              onChange={(e) => setC({ ...c, [k]: e.target.checked })}
            />
            {l}
          </label>
        ))}
      </div>
      <p className="muted small">Time entries stay on the finished task.</p>
    </Dialog>
  )
}

/** "Recurring task overview": the coming dates of the rule, read-only. */
export function RecurOverview({
  dates,
  item,
  onBack,
}: {
  dates: number[]
  item: Item | undefined
  onBack: () => void
}) {
  return (
    <div className="rec" role="group" aria-label="Recurring task overview">
      <div className="rec-head">
        <strong>Recurring task overview</strong>
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
      </div>
      {dates.length ? (
        <ol className="rec-overview">
          {dates.map((t) => (
            <li key={t}>
              <span>{item?.name ?? 'Task'}</span>
              <span className="muted">{summaryDate(t)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">No more occurrences.</p>
      )}
    </div>
  )
}

/** Skip to next date with an Undo toast (the overflow menu and the footer's Skip). */
export async function skipWithUndo(itemId: string): Promise<void> {
  const undo = await tracking.skipToNext(itemId)
  if (!undo) return
  const it = await db.items.get(itemId)
  const at = it ? primaryDate(it) : null
  showToast({
    text: at === null ? 'Skipped to the next date' : `Skipped to ${summaryDate(at)}`,
    action: { label: 'Undo', run: () => void undo() },
  })
}

/** Stop repeating with an Undo toast; the task and its history stay. */
export async function stopWithUndo(itemId: string): Promise<void> {
  const row = await tracking.recurrenceOf(itemId)
  if (!row) return
  await tracking.clearRecurrence(itemId)
  showToast({
    text: 'Stopped repeating',
    action: { label: 'Undo', run: () => void tracking.restoreRecurrence(row) },
  })
}

/** The recurrence icon after a repeating task's dates (ClickUp's Dates field), with its rule. */
export function RecurIcon({ itemId, format }: { itemId: string; format: TimeFormat }) {
  const { item, row, rule } = useRecurState(itemId)
  if (!rule || !item) return null
  const text = summaryOf(rule, item, undefined, row?.anchor_at, format)
  return (
    <span className="rec-icon" title={text} aria-label={text} role="img">
      <Repeat size={13} />
    </span>
  )
}
