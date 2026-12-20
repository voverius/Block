import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { useNow } from '../app'
import { formatClock, formatDuration } from '../lib/format'
import { trackedWithSubtasks } from '../lib/timer'
import { timerAction } from '../lib/taskModal'
import { toggleTaskTimer } from '../lib/timerShortcuts'
import { Button, Popover } from './controls'
import { EntryForm } from './EntryForm'
import { TimeEntries } from './TimeEntries'
import { ArrowLeftRight, Play, Plus, Square } from './icons'

const useEntries = () => useLiveQuery(() => db.time_entries.toArray(), [], [])
const useItems = () => useLiveQuery(() => db.items.toArray(), [], [])

/**
 * The task modal's one primary button (Codex Q12): Start timer; Stop timer with the elapsed
 * time while this task runs; Switch timer, naming the task it stops, while another one runs.
 */
export function TimerAction({ itemId }: { itemId: string }) {
  const entries = useEntries()
  const items = useItems()
  const action = timerAction(entries, itemId)
  const now = useNow(1000, action.kind !== 'start')
  const [pending, setPending] = useState(false)
  const run = () => {
    setPending(true)
    void toggleTaskTimer(itemId).finally(() => setPending(false))
  }
  if (action.kind === 'start') {
    return (
      <span className="tp-timer">
        <Button variant="primary" pending={pending} icon={<Play size={14} />} onClick={run}>
          Start timer
        </Button>
      </span>
    )
  }
  const elapsed = formatClock(Math.max(0, now - action.since))
  if (action.kind === 'stop') {
    return (
      <span className="tp-timer">
        <Button
          variant="primary"
          pending={pending}
          icon={<Square size={12} fill="currentColor" />}
          onClick={run}
        >
          Stop timer <span className="tp-elapsed">{elapsed}</span>
        </Button>
      </span>
    )
  }
  const other = items.find((i) => i.id === action.otherId)?.name ?? 'the running timer'
  return (
    <span className="tp-timer">
      <Button
        variant="primary"
        pending={pending}
        icon={<ArrowLeftRight size={14} />}
        aria-describedby={`tp-stops-${itemId}`}
        onClick={run}
      >
        Switch timer
      </Button>
      <span className="tp-stops" id={`tp-stops-${itemId}`}>
        Stops <span className="tp-stops-name">{other}</span> ({elapsed})
      </span>
    </span>
  )
}

const today = (now: number) => new Date(new Date(now).setHours(0, 0, 0, 0)).getTime()

/**
 * The Tracked property: the task's time with subtasks (`1h 20m` or `–`). It opens the breakdown
 * first (total, this task, subtasks, the entries with edit and delete), then Add time on request.
 * The timer itself is the modal's primary.
 */
export function TrackedValue({ itemId }: { itemId: string }) {
  const entries = useEntries()
  const items = useItems()
  const running = entries.some((e) => e.item_id === itemId && e.end_at === null && !e.deleted_at)
  const now = useNow(running ? 1000 : 60_000)
  const t = trackedWithSubtasks(entries, items, itemId, now)
  const total = t.own + t.subtasks
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const hasEntries = entries.some((e) => e.item_id === itemId && e.deleted_at === null)
  const close = () => {
    setOpen(false)
    setAdding(false)
  }
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="tp-value tp-tracked"
        aria-label={`Tracked ${total > 0 ? formatDuration(total) : 'none'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {total > 0 ? formatDuration(total) : <span className="tp-dash">–</span>}
      </button>
      {open && (
        <Popover label="Track time" anchor={anchor} onClose={close} className="tp-track-pop">
          <dl className="tp-track-sum">
            <div className="total">
              <dt>Total</dt>
              <dd>{formatDuration(total)}</dd>
            </div>
            <div>
              <dt>This task</dt>
              <dd>{t.own > 0 ? formatDuration(t.own) : '–'}</dd>
            </div>
            {t.subtasks > 0 && (
              <div>
                <dt>Subtasks</dt>
                <dd>{formatDuration(t.subtasks)}</dd>
              </div>
            )}
          </dl>
          {hasEntries ? (
            <TimeEntries itemId={itemId} />
          ) : (
            <p className="tp-track-none">
              {t.subtasks > 0
                ? 'All of this time was tracked on subtasks.'
                : 'No time tracked yet.'}
            </p>
          )}
          {adding ? (
            <EntryForm fixedItemId={itemId} dayMs={today(now)} onDone={() => setAdding(false)} />
          ) : (
            <div className="tp-track-foot">
              <Button icon={<Plus size={14} />} onClick={() => setAdding(true)}>
                Add time
              </Button>
            </div>
          )}
        </Popover>
      )}
    </>
  )
}

/** A task's tracked time with subtasks, for formulas of tracked time. */
export function useTrackedMs(itemId: string): number {
  const entries = useEntries()
  const items = useItems()
  const running = entries.some((e) => e.item_id === itemId && e.end_at === null && !e.deleted_at)
  const now = useNow(running ? 1000 : 60_000)
  const t = trackedWithSubtasks(entries, items, itemId, now)
  return t.own + t.subtasks
}
