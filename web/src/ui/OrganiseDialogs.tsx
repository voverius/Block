import { dayWords } from '../lib/dayFormat'
import { formatTimeOfDay } from '../lib/format'
import { wall } from '../lib/zone'
import { useMemo, useState } from 'react'
import { organise, useCurrentBuild } from '../data/organise'
import { useEntries, useItems } from '../app'
import { formatDuration, formatTracked } from '../lib/format'
import { previewOf, type Conflict, type OrganiseRecord } from '../lib/organise'
import type { Item } from '../lib/types'
import { Dialog, showToast } from './controls'

const when = (ms: number) => `${dayWords(wall(ms), { year: true })} ${formatTimeOfDay(ms)}`

/** Preview of the organisation with the exact counts, then the one action that applies it. */
export function OrganiseDialog({
  parent,
  listName,
  onClose,
}: {
  parent: Item
  listName: string
  onClose: () => void
}) {
  const items = useItems()
  const entries = useEntries()
  const pre = useMemo(() => previewOf(parent.id, items, entries), [parent.id, items, entries])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stale = !useCurrentBuild()
  const blockers = [
    ...(pre?.blockers ?? []),
    ...(stale ? ['Reload Block to the newest version first, then organise.'] : []),
  ]
  const run = async () => {
    setPending(true)
    const r = await organise.apply(parent.id)
    setPending(false)
    if (r.kind === 'applied') {
      onClose()
      showToast({
        text: `Organised ${r.record.children.length} ${listName} sessions by year.`,
        action: {
          label: 'Undo organisation',
          run: async () => void (await organise.undo(parent.id)),
        },
      })
    } else if (r.kind === 'blocked') setError(r.reason)
    else if (r.kind === 'stale-build') setError('Reload Block to the newest version first.')
    else onClose()
  }
  return (
    <Dialog
      title="Organise sessions by year"
      onClose={onClose}
      primary={{
        label: 'Organise',
        onSubmit: () => void run(),
        pending,
        disabled: !pre || blockers.length > 0,
      }}
      error={error}
      className="yb-dialog"
    >
      <p>Remove the yearly parent. Keep every session and its history.</p>
      {pre && (
        <ul className="yb-facts">
          <li>
            <b>{pre.parent.name}</b> is archived. It keeps its ID, notes and fields, and stays under
            Legacy summary.
          </li>
          <li>
            <b>{pre.children}</b> sessions become standalone
            {pre.byYear.length > 0 && (
              <> ({pre.byYear.map((y) => `${y.year}: ${y.count}`).join(', ')})</>
            )}
            . Their dates, status, fields and recurrence do not change.
          </li>
          {pre.nested > 0 && <li>{pre.nested} subtasks below those sessions keep their place.</li>}
          <li>
            <b>{pre.entryCount}</b> time entries ({formatDuration(pre.entryMs)}) stay on their
            sessions, unchanged.
          </li>
          <li>Earlier standalone sessions are not touched. You can undo this later.</li>
        </ul>
      )}
      {blockers.map((b) => (
        <p key={b} className="yb-block" role="alert">
          {b}
        </p>
      ))}
    </Dialog>
  )
}

/** Puts the original relations back; a session moved or deleted since is listed, not touched. */
export function UndoDialog({
  record,
  items,
  onClose,
}: {
  record: OrganiseRecord
  items: Item[]
  onClose: () => void
}) {
  const [pending, setPending] = useState(false)
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null)
  const name = (id: string) => items.find((i) => i.id === id)?.name ?? id
  const run = async () => {
    setPending(true)
    const r = await organise.undo(record.parentId)
    setPending(false)
    if (r.conflicts.length) setConflicts(r.conflicts)
    else onClose()
  }
  if (conflicts) {
    return (
      <Dialog title="Organisation undone, with conflicts" onClose={onClose}>
        <p>
          {conflicts.length} {conflicts.length === 1 ? 'session was' : 'sessions were'} moved or
          deleted since, so {conflicts.length === 1 ? 'it was' : 'they were'} left as{' '}
          {conflicts.length === 1 ? 'it is' : 'they are'}:
        </p>
        <ul className="yb-facts" data-testid="conflicts">
          {conflicts.slice(0, 12).map((c) => (
            <li key={c.id}>
              {name(c.id)} ({c.reason === 'deleted' ? 'deleted' : 'moved to another task'})
            </li>
          ))}
        </ul>
      </Dialog>
    )
  }
  return (
    <Dialog
      title="Undo organisation"
      onClose={onClose}
      primary={{ label: 'Undo organisation', onSubmit: () => void run(), pending }}
    >
      <p>
        {record.children.length} sessions go back under {record.parentName}, which returns from the
        archive. Edits you made since stay, and new sessions stay standalone.
      </p>
    </Dialog>
  )
}

/** What the archived yearly parent held when it was organised. */
export function LegacyDialog({
  record,
  items,
  onOpen,
  onClose,
}: {
  record: OrganiseRecord
  items: Item[]
  onOpen: (id: string) => void
  onClose: () => void
}) {
  const parent = items.find((i) => i.id === record.parentId)
  return (
    <Dialog title={`Legacy summary: ${record.parentName}`} onClose={onClose}>
      <ul className="yb-facts">
        <li>Organised {when(record.at)}.</li>
        <li>{record.children.length} sessions were under it.</li>
        <li>
          {record.entryCount} time entries, {formatTracked(record.entryMs)} tracked on them.
        </li>
        {parent && <li>Status: {parent.status === 'complete' ? 'Complete' : parent.status}.</li>}
        {parent?.description_md && <li>{parent.description_md}</li>}
      </ul>
      {parent && (
        <button className="link ui-accent-link" onClick={() => onOpen(parent.id)}>
          Open the archived task
        </button>
      )}
    </Dialog>
  )
}
