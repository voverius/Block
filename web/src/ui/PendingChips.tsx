import { useState } from 'react'
import { useContainers } from '../app'
import { formatChip } from '../lib/dates'
import { mergeApplied, type Applied, type Pending } from '../lib/slash'
import { statusLabel } from '../lib/status'
import { containerLabel } from '../lib/tree'
import { X } from './icons'

/** Choices from slash commands in a creation form; they apply when the task is saved. */
export function usePending() {
  const [pending, setPending] = useState<Pending>({})
  return {
    pending,
    apply: (a: Applied) => setPending((p) => mergeApplied(p, a)),
    clear: () => setPending({}),
    set: setPending,
  }
}

/** The pending choices as removable chips. */
export function PendingChips({
  pending,
  onChange,
  skip,
}: {
  pending: Pending
  onChange: (p: Pending) => void
  /** Choices shown elsewhere, e.g. the list in a form with a list selector. */
  skip?: 'containerId'
}) {
  const containers = useContainers()
  const now = Date.now()
  const chips: [string, string, Partial<Pending>][] = []
  if (pending.containerId && skip !== 'containerId')
    chips.push([
      'list',
      containerLabel(containers, pending.containerId),
      { containerId: undefined },
    ])
  if (pending.status) chips.push(['status', statusLabel(pending.status), { status: undefined }])
  if (pending.start_at != null)
    chips.push(['start', `Start ${formatChip(pending.start_at, now)}`, { start_at: undefined }])
  if (pending.due_at != null)
    chips.push(['due', `Due ${formatChip(pending.due_at, now)}`, { due_at: undefined }])
  if (chips.length === 0) return null
  return (
    <span className="pending-chips">
      {chips.map(([k, label, off]) => (
        <span key={k} className="pending-chip">
          {label}
          <button
            type="button"
            className="icon-btn"
            aria-label={`Remove ${label}`}
            onClick={() => onChange({ ...pending, ...off })}
          >
            <X size={11} />
          </button>
        </span>
      ))}
    </span>
  )
}
