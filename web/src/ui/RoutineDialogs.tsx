import { useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useContainers, useNow } from '../app'
import { db } from '../data/db'
import { routineActions, type TargetInput } from '../data/routineActions'
import { store } from '../data/store'
import { useRoutines } from '../data/routineView'
import { useSettings } from '../data/settings'
import { describeRule, normalizeRule } from '../lib/recurrence'
import { containerPath } from '../lib/tree'
import { scheduledMask, nextMonday, weekdayIndex, type Ymd } from '../lib/routines'
import {
  dayWord,
  dotsSummary,
  effectText,
  firstRuleDay,
  repeatRule,
  shortDay,
  targetText,
  taskRoutineLabel,
  weekdayNames,
} from '../lib/routineUi'
import { wallToMs, zoneDayKey } from '../lib/zone'
import { Button, Dialog, Field, Menu, Select, TimeInput, type MenuItem } from './controls'
import { ListPick } from './SlashPickers'
import { DayDot } from './RoutineDots'
import { CheckInButton, RoutineRow, runRoutine } from './RoutinesCard'

const LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

interface Goal {
  mode: 'scheduled' | 'weekly'
  perWeek: number
}
const toInput = (g: Goal): TargetInput =>
  g.mode === 'weekly' ? { mode: 'weekly', perWeek: g.perWeek } : { mode: 'scheduled' }

/** Scheduled days or N days per week. Scheduled days follow the task's own repeat. */
function GoalFields({
  value,
  onChange,
  scheduleDays,
}: {
  value: Goal
  onChange: (g: Goal) => void
  /** Monday-first days of the repeat; null when the repeat has no fixed days. */
  scheduleDays: number | null
}) {
  const canSchedule = scheduleDays !== null
  return (
    <fieldset className="rt-goal">
      <legend>Goal</legend>
      <div className="rt-seg" role="radiogroup" aria-label="Goal type">
        <button
          type="button"
          role="radio"
          aria-checked={value.mode === 'scheduled'}
          disabled={!canSchedule}
          onClick={() => onChange({ ...value, mode: 'scheduled' })}
        >
          Scheduled days
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={value.mode === 'weekly'}
          onClick={() => onChange({ ...value, mode: 'weekly' })}
        >
          N days per week
        </button>
      </div>
      {value.mode === 'weekly' ? (
        <div className="rt-n" role="radiogroup" aria-label="Days per week">
          {[1, 2, 3, 4, 5, 6, 7].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={value.perWeek === n}
              onClick={() => onChange({ ...value, perWeek: n })}
            >
              {n}
            </button>
          ))}
        </div>
      ) : (
        <p className="rt-note">
          {canSchedule
            ? `Every day the task is scheduled counts: ${
                scheduleDays === 127 ? 'every day' : weekdayNames(scheduleDays)
              }.`
            : 'This repeat has no fixed days. Choose N days per week.'}
        </p>
      )}
    </fieldset>
  )
}

const defaultGoal = (days: number | null): Goal =>
  days === null ? { mode: 'weekly', perWeek: 3 } : { mode: 'scheduled', perWeek: 3 }

/**
 * Add routine (Overview) or Track as routine (a recurring task's details, `itemId` given).
 * Use a recurring task, or create one with the routine, then pick the goal.
 */
export function AddRoutineDialog({
  onClose,
  onCreated,
  itemId,
}: {
  onClose: () => void
  onCreated?: (id: string) => void
  itemId?: string
}) {
  const containers = useContainers()
  const [mode, setMode] = useState<'use' | 'create'>('use')
  const [picked, setPicked] = useState<string | null>(itemId ?? null)
  const [name, setName] = useState('')
  const [listId, setListId] = useState<string | null>(null)
  const [pickList, setPickList] = useState(false)
  const listBtn = useRef<HTMLButtonElement>(null)
  const [days, setDays] = useState<number[]>([1, 3, 5])
  const [timed, setTimed] = useState(false)
  const [start, setStart] = useState<number | null>(7 * 60)
  const [length, setLength] = useState('30')
  const [goal, setGoal] = useState<Goal | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const taken = useRoutines({ archived: true })
  const series = useLiveQuery(async () => {
    const [recs, items] = await Promise.all([db.recurrences.toArray(), db.items.toArray()])
    const byId = new Map(items.map((i) => [i.id, i]))
    return recs
      .filter((r) => r.deleted_at === null)
      .map((r) => ({ rec: r, item: byId.get(r.item_id) }))
      .filter((x) => x.item && x.item.deleted_at === null && !x.item.archived)
      .map((x) => ({ rec: x.rec, item: x.item! }))
  }, [])
  const options = useMemo(
    () =>
      (series ?? [])
        .filter((s) => !taken?.some((t) => t.id === s.rec.id))
        .sort((a, b) => a.item.name.localeCompare(b.item.name))
        .map((s) => ({
          value: s.item.id,
          label: s.item.name,
          hint: containerPath(containers, s.item.container_id)
            .map((id) => containers.find((c) => c.id === id)?.name ?? '')
            .join(' / '),
        })),
    [series, taken, containers],
  )
  const chosen = series?.find((s) => s.item.id === picked)
  const useDays = chosen
    ? scheduledMask(normalizeRule(chosen.rec.rule))
    : mode === 'create'
      ? days.length === 7
        ? 127
        : days.length
          ? days.reduce((m, d) => m | (1 << ((d + 6) % 7)), 0)
          : null
      : null
  const g = goal ?? defaultGoal(useDays)
  const effective: Goal = g.mode === 'scheduled' && useDays === null ? { ...g, mode: 'weekly' } : g
  const fixed = itemId !== undefined
  const listLabel = listId
    ? containerPath(containers, listId)
        .map((id) => containers.find((c) => c.id === id)?.name ?? '')
        .join(' / ')
    : 'Choose a list'

  const ready = mode === 'use' ? picked !== null : name.trim() !== '' && listId && days.length > 0

  async function submit() {
    setSaving(true)
    setError(null)
    try {
      let id: string | undefined
      if (mode === 'use' || fixed) {
        id = (await routineActions.createRoutine(picked!, toInput(effective)))?.id
      } else {
        const today = zoneDayKey(store.now())
        const first = firstRuleDay(days, today)
        const at = (min: number) => {
          const [y, m, d] = first.split('-').map(Number)
          return wallToMs(y!, m! - 1, d!, Math.floor(min / 60), min % 60, 0, 0)
        }
        const when = timed && start !== null
        id = (
          await routineActions.createRecurringRoutine({
            containerId: listId!,
            name: name.trim(),
            rule: repeatRule(days, when ? start : null),
            target: toInput(effective),
            ...(when ? { start_at: at(start), due_at: at(start + Number(length)) } : {}),
          })
        )?.id
      }
      if (!id) throw new Error('That task does not repeat')
      onCreated?.(id)
      if (!onCreated) onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      title={fixed ? 'Track as routine' : 'Add routine'}
      onClose={onClose}
      error={error}
      primary={{
        label: fixed ? 'Track routine' : 'Add routine',
        onSubmit: () => void submit(),
        pending: saving,
        disabled: !ready,
      }}
      className="rt-dialog"
    >
      {!fixed && (
        <div className="rt-seg" role="radiogroup" aria-label="Routine source">
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'use'}
            onClick={() => setMode('use')}
          >
            Use recurring task
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === 'create'}
            onClick={() => setMode('create')}
          >
            Create recurring task
          </button>
        </div>
      )}
      {mode === 'use' && !fixed && (
        <Field label="Recurring task">
          {() =>
            options.length ? (
              <Select
                label="Recurring task"
                hideLabel
                value={picked}
                options={options}
                onChange={setPicked}
                placeholder="Choose a recurring task"
              />
            ) : (
              <p className="rt-note">
                Every recurring task is already a routine, or none exists yet. Create one here.
              </p>
            )
          }
        </Field>
      )}
      {mode === 'create' && !fixed && (
        <>
          <Field label="Name">
            {({ id }) => (
              <input
                id={id}
                className="ui-input"
                value={name}
                placeholder="Gym"
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
          <Field label="List">
            {() => (
              <>
                <button
                  ref={listBtn}
                  type="button"
                  className="btn rt-pick"
                  aria-haspopup="dialog"
                  onClick={() => setPickList(true)}
                >
                  {listLabel}
                </button>
                {pickList && (
                  <ListPick
                    anchor={listBtn}
                    label="Choose list"
                    current={listId ?? undefined}
                    onClose={() => setPickList(false)}
                    onPick={(id) => {
                      setListId(id)
                      setPickList(false)
                    }}
                  />
                )}
              </>
            )}
          </Field>
          <fieldset className="rt-goal">
            <legend>Repeats on</legend>
            <div className="rt-n" role="group" aria-label="Repeat days">
              {[1, 2, 3, 4, 5, 6, 0].map((d, i) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={days.includes(d)}
                  aria-label={NAMES[i]}
                  onClick={() =>
                    setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])
                  }
                >
                  {LETTERS[i]}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="rt-check">
            <input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} />
            Show at a time in the calendar
          </label>
          {timed && (
            <div className="rt-time">
              <TimeInput label="Starts" value={start} onChange={setStart} />
              <Field label="Length">
                {() => (
                  <Select
                    label="Length"
                    hideLabel
                    value={length}
                    onChange={setLength}
                    options={['15', '30', '45', '60', '90'].map((m) => ({
                      value: m,
                      label: `${m} min`,
                    }))}
                  />
                )}
              </Field>
            </div>
          )}
        </>
      )}
      <GoalFields value={effective} onChange={setGoal} scheduleDays={useDays} />
      <p className="rt-note">
        The goal counts the days you finish. The task’s repeat decides when it appears in the
        calendar. Changing one never changes the other.
      </p>
    </Dialog>
  )
}

/** All routines, archived ones last; a row opens its detail. */
export function RoutinesListDialog({
  onClose,
  onDetail,
  onAdd,
}: {
  onClose: () => void
  onDetail: (id: string) => void
  onAdd: () => void
}) {
  const tick = useNow(30_000)
  const all = useRoutines({ archived: true, tick }) ?? []
  const live = all.filter((r) => !r.archived)
  const archived = all.filter((r) => r.archived)
  return (
    <Dialog
      title="Routines"
      onClose={onClose}
      cancelLabel="Close"
      primary={{ label: 'Add routine', onSubmit: onAdd }}
      className="rt-dialog"
    >
      {all.length === 0 && (
        <p className="hm-empty">
          No routines yet. Track a repeating task to see its week, with one tap to check in.
        </p>
      )}
      <ul className="hm-list rt-list">
        {live.map((r) => (
          <RoutineRow key={r.id} r={r} onOpen={() => onDetail(r.id)} />
        ))}
      </ul>
      {archived.length > 0 && (
        <>
          <h3 className="rt-h">Archived</h3>
          <ul className="hm-list rt-list">
            {archived.map((r) => (
              <RoutineRow key={r.id} r={r} onOpen={() => onDetail(r.id)} />
            ))}
          </ul>
        </>
      )}
    </Dialog>
  )
}

/** Routine detail: goal and calendar repeat side by side, history correction, pause, archive. */
export function RoutineDetailDialog({
  id,
  onClose,
  onOpenTask,
}: {
  id: string
  onClose: () => void
  onOpenTask?: (itemId: string) => void
}) {
  const tick = useNow(30_000)
  const routines = useRoutines({ archived: true, tick })
  const r = routines?.find((x) => x.id === id)
  const rec = useLiveQuery(() => db.recurrences.get(id), [id])
  const settings = useSettings()
  const [editing, setEditing] = useState(false)
  const [goal, setGoal] = useState<Goal | null>(null)
  const [saved, setSaved] = useState<Ymd | null>(null)
  const [menu, setMenu] = useState<{ date: Ymd; x: number; y: number } | null>(null)
  if (!r) return null
  const today = zoneDayKey(store.now())
  const rule = rec && rec.deleted_at === null ? normalizeRule(rec.rule) : null
  const days = rule ? scheduledMask(rule) : null
  const current =
    goal ??
    (r.target ? { mode: r.target.mode, perWeek: r.target.per_week ?? 3 } : defaultGoal(days))
  const effective: Goal =
    current.mode === 'scheduled' && days === null ? { ...current, mode: 'weekly' } : current
  const act = (fn: () => Promise<unknown>) => void runRoutine(fn)

  const entry = (date: Ymd) => r.history.flatMap((w) => w.days).find((d) => d.date === date)
  const items = (date: Ymd): MenuItem[] => {
    const state = entry(date)?.state
    const isToday = date === today
    const out: MenuItem[] = []
    if (isToday && r.today.hasRealOccurrence && state !== 'done') {
      out.push({ label: 'Done today', onClick: () => act(() => routineActions.doneToday(id)) })
      if (r.today.canSkip)
        out.push({ label: 'Skip today', onClick: () => act(() => routineActions.skipToday(id)) })
    } else {
      if (state !== 'done')
        out.push({
          label: 'Record check-in',
          onClick: () => act(() => routineActions.recordCheckIn(id, date, 'done')),
        })
      if (state !== 'skipped')
        out.push({
          label: 'Mark skipped',
          onClick: () => act(() => routineActions.recordCheckIn(id, date, 'skipped')),
        })
    }
    if (state === 'done' || state === 'skipped' || state === 'cancelled')
      out.push({
        label: 'Remove entry',
        sep: true,
        onClick: () => act(() => routineActions.removeCheckIn(id, date)),
      })
    return out
  }

  async function saveGoal() {
    const from = await routineActions.setTarget(id, toInput(effective))
    setSaved(from)
    setEditing(false)
    setGoal(null)
  }

  return (
    <Dialog title={r.name} onClose={onClose} cancelLabel="Close" className="rt-dialog rt-detail">
      <p className="rt-path">
        {r.listPath.join(' / ')}
        {r.archived ? ' · Archived' : r.paused ? ' · Paused' : ''}
        {r.seriesEnded ? ' · The task no longer repeats' : ''}
      </p>

      <section className="rt-sec" aria-label="Progress">
        <div className="rt-big">
          <span className="rt-dots" role="img" aria-label={dotsSummary(r.stats.week.days)}>
            {r.stats.week.days.map((d) => (
              <DayDot key={d.date} state={d.state} />
            ))}
          </span>
          <strong>{r.stats.week.label || '–'}</strong>
          <CheckInButton r={r} />
        </div>
        <dl className="rt-facts">
          <dt>Consistency</dt>
          <dd>
            {r.stats.consistency.label}
            {r.stats.consistency.pct !== null && (
              <span className="rt-sub">
                {' '}
                over the last {r.stats.consistency.weeks} full week
                {r.stats.consistency.weeks === 1 ? '' : 's'}
              </span>
            )}
          </dd>
          {r.stats.runLabel && (
            <>
              <dt>Run</dt>
              <dd>{r.stats.runLabel}</dd>
            </>
          )}
        </dl>
        {r.today.canSkip && (
          <div className="rt-today">
            <Button onClick={() => act(() => routineActions.skipToday(id))}>Skip today</Button>
            <Button onClick={() => act(() => routineActions.cancelToday(id))}>Cancel today</Button>
          </div>
        )}
      </section>

      <section className="rt-sec" aria-label="Goal and calendar">
        <h3 className="rt-h">Goal and calendar</h3>
        <dl className="rt-facts">
          <dt>Goal</dt>
          <dd>{r.target ? targetText(r.target) : 'None'}</dd>
          {r.pendingTarget && (
            <>
              <dt>From {shortDay(r.pendingTarget.effective_from)}</dt>
              <dd>{targetText(r.pendingTarget)}</dd>
            </>
          )}
          <dt>Calendar repeat</dt>
          <dd>{rule ? describeRule(rule, { format: settings.timeFormat }) : 'Not repeating'}</dd>
        </dl>
        <p className="rt-note">
          The goal counts the days you finish. The calendar repeat decides when the task appears.
          Changing the goal never moves tasks or adds calendar blocks.
        </p>
        {saved && !editing && <p className="rt-note ok">New goal. {effectText(saved)}.</p>}
        {editing ? (
          <>
            <GoalFields value={effective} onChange={setGoal} scheduleDays={days} />
            <p className="rt-note">{effectText(nextMonday(today))}. This week keeps its goal.</p>
            <div className="rt-today">
              <Button variant="primary" onClick={() => act(saveGoal)}>
                Save goal
              </Button>
              <Button
                onClick={() => {
                  setEditing(false)
                  setGoal(null)
                }}
              >
                Cancel
              </Button>
            </div>
          </>
        ) : (
          !r.archived && <Button onClick={() => setEditing(true)}>Change goal</Button>
        )}
      </section>

      <section className="rt-sec" aria-label="History">
        <h3 className="rt-h">History</h3>
        <div className="rt-hist" role="group" aria-label="Check-in dates">
          <div className="rt-hist-row head" aria-hidden>
            <span />
            {LETTERS.map((l, i) => (
              <span key={i}>{l}</span>
            ))}
          </div>
          {r.history.map((w) => (
            <div key={w.monday} className="rt-hist-row">
              <span className="rt-wk">{shortDay(w.monday)}</span>
              {w.days.map((d) => {
                const future = d.date > today
                return (
                  <button
                    key={d.date}
                    type="button"
                    className={`rt-day${d.date === today ? ' today' : ''}`}
                    disabled={future || r.archived}
                    aria-label={`${NAMES[weekdayIndex(d.date)]} ${shortDay(d.date)}: ${dayWord(d.state)}`}
                    onClick={(e) => {
                      const b = e.currentTarget.getBoundingClientRect()
                      setMenu({ date: d.date, x: b.left, y: b.bottom })
                    }}
                  >
                    <DayDot state={d.state} size={20} />
                  </button>
                )
              })}
            </div>
          ))}
        </div>
        <p className="rt-note">
          Tap a date to record a check-in. Past dates change this history only, never today’s task.
          Future dates are locked.
        </p>
      </section>

      <div className="rt-foot">
        {!r.archived &&
          (r.paused ? (
            <Button onClick={() => act(() => routineActions.resume(id))}>Resume</Button>
          ) : (
            <Button onClick={() => act(() => routineActions.pause(id))}>Pause</Button>
          ))}
        <Button onClick={() => act(() => routineActions.archive(id, !r.archived))}>
          {r.archived ? 'Restore' : 'Archive'}
        </Button>
        {r.itemId && onOpenTask && (
          <Button
            onClick={() => {
              onClose()
              onOpenTask(r.itemId!)
            }}
          >
            Open task
          </Button>
        )}
      </div>
      {menu && (
        <Menu
          label={`${shortDay(menu.date)} check-in`}
          anchor={{ x: menu.x, y: menu.y }}
          onClose={() => setMenu(null)}
          items={items(menu.date)}
        />
      )}
    </Dialog>
  )
}

/** The Routine row of a recurring task's details: Track as routine, or its progress. */
export function TaskRoutine({
  itemId,
  onOpenTask,
}: {
  itemId: string
  onOpenTask?: (id: string) => void
}) {
  const rec = useLiveQuery(async () => {
    const rows = await db.recurrences.where('item_id').equals(itemId).toArray()
    return rows.find((x) => x.deleted_at === null) ?? null
  }, [itemId])
  const routines = useRoutines({ archived: true })
  const [dlg, setDlg] = useState<'track' | 'detail' | null>(null)
  if (!rec || !routines) return null
  const mine = routines.find((x) => x.id === rec.id)
  return (
    <div className="tp-prop wide">
      <span className="tp-label">Routine</span>
      <span className="tp-val">
        <button
          type="button"
          className="tp-value"
          onClick={() => setDlg(mine ? 'detail' : 'track')}
        >
          {mine
            ? taskRoutineLabel({ archived: mine.archived, weekLabel: mine.stats.week.label })
            : 'Track as routine'}
        </button>
      </span>
      {dlg === 'track' && <AddRoutineDialog itemId={itemId} onClose={() => setDlg(null)} />}
      {dlg === 'detail' && mine && (
        <RoutineDetailDialog id={mine.id} onClose={() => setDlg(null)} onOpenTask={onOpenTask} />
      )}
    </div>
  )
}
