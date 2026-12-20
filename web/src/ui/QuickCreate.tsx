import { useMemo, useState } from 'react'
import { useContainers, usePersisted } from '../app'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { fmtRange } from '../lib/calendar'
import { containerKind, containerLabel } from '../lib/tree'
import { pickableContainers } from '../lib/picker'
import { useEscape } from './ContextMenu'
import { PendingChips, usePending } from './PendingChips'
import { SlashField } from './SlashField'
import { withKeys } from '../lib/touch'
import { ChevronDown, ListChecks } from './icons'

const actions = makeActions(store)

export interface Range {
  start: number
  end: number
  allDay: boolean
}

interface Props {
  x: number
  y: number
  range?: Range
  /** Preferred list, usually the sidebar selection. */
  selected: string | null
  onClose: () => void
  onCreated?: (itemId: string, containerId: string) => void
  onNotice: (msg: string) => void
}

/** Title box for a new task. The list defaults to the selection, else the last one used. */
export function QuickCreate({ x, y, range, selected, onClose, onCreated, onNotice }: Props) {
  const containers = useContainers()
  const [last, setLast] = usePersisted<string | null>('block.lastList', null)
  // The shared picker rules: no archived or hidden locations, nor anything below one.
  const live = useMemo(() => pickableContainers(containers), [containers])
  const pick =
    [selected, last].find((id) => id && live.some((c) => c.id === id)) ??
    (live.find((c) => c.parent_id !== null) ?? live[0])?.id ??
    ''
  const [chosen, setTarget] = useState('')
  const target = live.some((c) => c.id === chosen) ? chosen : pick
  const [name, setName] = useState('')
  const { pending, apply, set: setPending } = usePending()
  const [listOpen, setListOpen] = useState(false)
  useEscape(onClose)
  const left = Math.max(4, Math.min(x, window.innerWidth - 300))
  const top = Math.max(4, Math.min(y, window.innerHeight - 150))

  const submit = async () => {
    if (!target) {
      onNotice('Create a space and a list in the sidebar first.')
      onClose()
      return
    }
    const title = name.trim() || 'New task'
    const base = range ? { start_at: range.start, due_at: range.end } : undefined
    const item = await actions.createTaskWith(target, title, pending, base)
    setLast(item.container_id)
    onClose()
    onCreated?.(item.id, item.container_id)
  }

  return (
    <>
      <div className="qc-scrim" onMouseDown={onClose} />
      <form
        className="cm pop qc"
        style={{ left, top }}
        aria-label="New task"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <SlashField
          autoFocus
          placeholder="Task name, / for commands"
          aria-label="Task name"
          value={name}
          onValueChange={setName}
          submitOnCtrlEnter
          slash={{
            ids: ['move', 'status', 'due', 'start', 'today', 'closed'],
            dates: {
              start_at: pending.start_at ?? range?.start ?? null,
              due_at: pending.due_at ?? range?.end ?? null,
            },
            onApply: (a) => (a.kind === 'move' ? setTarget(a.containerId) : apply(a)),
          }}
        />
        <PendingChips pending={pending} onChange={setPending} />
        {range && !range.allDay && (
          <span className="muted small">
            {new Date(range.start).toLocaleDateString('en-GB', {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
            })}{' '}
            {fmtRange(range.start, range.end, true)}
          </span>
        )}
        <span className="qc-list">
          <button
            type="button"
            className="fp-val"
            aria-haspopup="listbox"
            aria-expanded={listOpen}
            onClick={() => setListOpen(!listOpen)}
          >
            <span className="qc-list-name">
              <ListChecks size={14} />
              {target ? containerLabel(live, target) : 'Select List…'}
            </span>
            <ChevronDown size={14} />
          </button>
          {listOpen && (
            <div className="fp-list" role="listbox" aria-label="List">
              {live
                .filter(
                  (c) =>
                    containerKind(
                      c,
                      live.some((k) => k.parent_id === c.id),
                    ) === 'list',
                )
                .map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="option"
                    aria-selected={c.id === target}
                    className="pop-row"
                    onClick={() => {
                      setTarget(c.id)
                      setListOpen(false)
                    }}
                  >
                    {containerLabel(live, c.id)}
                  </button>
                ))}
            </div>
          )}
        </span>
        <div className="form-actions">
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn primary"
            title={withKeys('Create task', 'Ctrl+Enter')}
          >
            Create
          </button>
        </div>
      </form>
    </>
  )
}
