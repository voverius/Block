import { useState } from 'react'
import { tracking } from '../data/tracking'
import { useContainers, useEntries, useItems, useNow } from '../app'
import { useSettings } from '../data/settings'
import { clockText } from '../lib/settings'
import { formatClock, formatDuration } from '../lib/format'
import { containerPath } from '../lib/tree'
import { entriesOnDay, runningEntries, timerColor, trackedOnDay } from '../lib/timer'
import { zoneDayStart } from '../lib/zone'
import type { Container, Item, TimeEntry } from '../lib/types'
import { Button, IconButton, Select } from './controls'
import { EntryForm, useTaskOptions } from './EntryForm'
import { Play, Plus, Square, Trash2 } from './icons'

/** "Work / Client / List": where a task lives, for the breadcrumb under the task name. */
export function breadcrumb(containers: Container[], item: Item | undefined): string {
  if (!item) return ''
  const names = new Map(containers.map((c) => [c.id, c.name]))
  return containerPath(containers, item.container_id)
    .map((id) => names.get(id))
    .filter((n): n is string => !!n)
    .join(' / ')
}

function Current({
  entry,
  item,
  large,
  now,
  onClose,
  onOpen,
}: {
  entry: TimeEntry
  item: Item | undefined
  large: boolean
  now: number
  onClose: () => void
  onOpen?: (id: string) => void
}) {
  const containers = useContainers()
  const name = item?.name ?? 'No task'
  return (
    <section className="tm-now" aria-label="Running timer">
      {large && <div className="tm-clock">{formatClock(now - entry.start_at)}</div>}
      <div className="tm-task">
        {item && onOpen ? (
          <button
            type="button"
            className="tm-name link"
            title="Open task"
            onClick={() => {
              onClose()
              onOpen(item.id)
            }}
          >
            {name}
          </button>
        ) : (
          <span className="tm-name">{name}</span>
        )}
        {item && <span className="tm-crumb">{breadcrumb(containers, item)}</span>}
      </div>
      <Button
        icon={<Square size={12} fill="currentColor" />}
        onClick={() => {
          void tracking.stopTimer()
          onClose()
        }}
      >
        Stop timer
      </Button>
    </section>
  )
}

/**
 * The timer popover (desktop) and sheet (phone): the running task, a task switcher, manual
 * Add time and today's entries. `large` shows the elapsed time big (the phone sheet).
 */
export function TrackTimePanel({
  onClose,
  onOpen,
  large = false,
}: {
  onClose: () => void
  onOpen?: (id: string) => void
  large?: boolean
}) {
  const entries = useEntries()
  const items = useItems()
  const containers = useContainers()
  const { timeFormat } = useSettings()
  const running = runningEntries(entries)[0]
  const now = useNow(1000, running !== undefined)
  const [adding, setAdding] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const options = useTaskOptions(null).filter((o) => !running || o.value !== running.item_id)
  const item = (id: string | null) => items.find((i) => i.id === id)
  const today = entriesOnDay(entries, now)
  const total = trackedOnDay(entries, now)
  const dayMs = zoneDayStart(now)

  return (
    <div className="tm">
      {running ? (
        <Current
          entry={running}
          item={item(running.item_id)}
          large={large}
          now={now}
          onClose={onClose}
          onOpen={onOpen}
        />
      ) : (
        <p className="tm-idle">No timer running</p>
      )}
      <Select
        label="Switch task"
        hideLabel
        className="tm-switch"
        value={null}
        options={options}
        placeholder={running ? 'Switch task…' : 'Start timer on…'}
        onChange={(v) => {
          void tracking.startTimer(
            v || null,
            running ? { description: running.description, billable: running.billable } : {},
          )
          onClose()
        }}
      />
      {adding ? (
        <section className="tm-add" aria-label="Add time">
          <h3 className="tm-head">Add time</h3>
          <EntryForm
            dayMs={dayMs}
            saveVariant={running ? 'secondary' : 'primary'}
            onDone={() => setAdding(false)}
          />
        </section>
      ) : (
        <Button
          variant="ghost"
          className="tm-add-btn"
          icon={<Plus size={14} />}
          onClick={() => setAdding(true)}
        >
          Add time
        </Button>
      )}
      <section aria-label="Today">
        <h3 className="tm-head">
          <span>Today</span>
          <span className="tm-total">{formatDuration(total)}</span>
        </h3>
        {today.length === 0 && <p className="tm-empty">Nothing tracked today.</p>}
        <ul className="tm-list">
          {today.map((e) => {
            const it = item(e.item_id)
            if (editId === e.id) {
              return (
                <li key={e.id} className="tm-edit">
                  <EntryForm entry={e} dayMs={dayMs} onDone={() => setEditId(null)} />
                </li>
              )
            }
            const live = e.end_at === null
            const color = it ? timerColor(containers, it.container_id) : null
            return (
              <li key={e.id} className="tm-entry">
                <span className="tm-dot" style={color ? { background: color } : undefined} />
                <button
                  type="button"
                  className="tm-entry-main"
                  aria-label={`Edit entry ${it?.name ?? 'No task'}`}
                  onClick={() => setEditId(e.id)}
                >
                  <span className="tm-entry-name">{it?.name ?? 'No task'}</span>
                  <span className="tm-entry-when">
                    {clockText(e.start_at, timeFormat)}–
                    {live ? 'now' : clockText(e.end_at!, timeFormat)}
                    {e.description ? ` · ${e.description}` : ''}
                  </span>
                </button>
                <span className="tm-dur">
                  {live ? formatClock(now - e.start_at) : formatDuration(e.duration_ms ?? 0)}
                </span>
                {!live && (
                  <IconButton
                    label="Resume"
                    icon={<Play size={12} fill="currentColor" />}
                    onClick={() => {
                      void tracking.resumeEntry(e)
                      onClose()
                    }}
                  />
                )}
                {!live && (
                  <IconButton
                    label="Delete entry"
                    icon={<Trash2 size={14} />}
                    onClick={() => void tracking.deleteEntry(e.id)}
                  />
                )}
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}
