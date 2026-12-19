import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { formatDayHeader, formatDuration, formatTimeOfDay } from '../lib/format'
import { enableNotifications } from '../lib/useReminders'
import { parseReminderWhen, REMIND_PRESETS, triggerTime } from '../lib/reminders'
import { Modal } from './Modal'
import { Trash2 } from './icons'

const KIND_LABEL = { at: 'At', before_start: 'Before start', before_due: 'Before due' }

/** Create reminders (natural time or relative to the task dates) and list the task's own. */
export function ReminderDialog({
  itemId,
  onClose,
}: {
  itemId: string | null
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [perm, setPerm] = useState<string>(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  )
  const item = useLiveQuery(() => (itemId ? db.items.get(itemId) : undefined), [itemId])
  const list = useLiveQuery(
    async () =>
      (await db.reminders.toArray()).filter(
        (r) => r.deleted_at === null && r.fired_at === null && r.item_id === itemId,
      ),
    [itemId],
    [],
  )

  const add = async () => {
    const at = parseReminderWhen(text, Date.now())
    if (at === null) {
      setError('Try "in 30m", "tomorrow 9am" or "16:00"')
      return
    }
    await tracking.createReminder(itemId, { at })
    setText('')
    setError(null)
  }

  return (
    <Modal title="Remind me" onClose={onClose}>
      <div className="pad">
        <h2>Remind me{item ? `: ${item.name}` : ''}</h2>
        <form
          className="rec-row"
          onSubmit={(e) => {
            e.preventDefault()
            void add()
          }}
        >
          <input
            className="grow"
            aria-label="When"
            placeholder="in 30m, tomorrow 9am, 16:00"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setError(null)
            }}
            autoFocus
          />
          <button className="btn primary" type="submit">
            Add
          </button>
        </form>
        {error && (
          <div className="red small" role="alert">
            {error}
          </div>
        )}
        <div className="rem-presets">
          {REMIND_PRESETS.filter((p) => itemId || !p.label.match(/start|due/i)).map((p) => (
            <button
              key={p.label}
              className="btn"
              onClick={() => void tracking.createReminder(itemId, p.spec(Date.now()))}
            >
              {p.label}
            </button>
          ))}
        </div>
        <h3>Pending</h3>
        <ul className="rem-list">
          {list.map((r) => {
            const t = triggerTime(r, item)
            return (
              <li key={r.id}>
                <span className="grow">
                  {r.kind === 'at'
                    ? ''
                    : KIND_LABEL[r.kind] +
                      (r.offset_ms ? ` ${formatDuration(r.offset_ms)}` : '') +
                      ' '}
                  {t === null ? (
                    <span className="muted">(no date on task)</span>
                  ) : (
                    <span className="muted">
                      {formatDayHeader(t)} {formatTimeOfDay(t)}
                    </span>
                  )}
                </span>
                <button
                  className="icon-btn red"
                  aria-label="Delete reminder"
                  onClick={() => void tracking.deleteReminder(r.id)}
                >
                  <Trash2 size={14} />
                </button>
              </li>
            )
          })}
          {list.length === 0 && <li className="muted small">None</li>}
        </ul>
        {perm !== 'granted' && perm !== 'unsupported' && (
          <button className="btn" onClick={() => void enableNotifications().then(setPerm)}>
            Enable notifications{perm === 'denied' ? ' (blocked in browser settings)' : ''}
          </button>
        )}
        {perm === 'unsupported' && (
          <p className="muted small">
            Notifications are not supported here; reminders show in the app.
          </p>
        )}
      </div>
    </Modal>
  )
}

export default ReminderDialog

/** Open the reminder dialog for a task (or a free reminder) from anywhere. */
export const openReminders = (itemId: string | null) =>
  window.dispatchEvent(new CustomEvent('block:reminders', { detail: { itemId } }))

/** Mounted once (top bar): listens for openReminders and shows the dialog. */
export function ReminderHost() {
  const [target, setTarget] = useState<{ itemId: string | null } | null>(null)
  useEffect(() => {
    const on = (e: Event) => setTarget((e as CustomEvent<{ itemId: string | null }>).detail)
    window.addEventListener('block:reminders', on)
    return () => window.removeEventListener('block:reminders', on)
  }, [])
  return target ? <ReminderDialog itemId={target.itemId} onClose={() => setTarget(null)} /> : null
}
