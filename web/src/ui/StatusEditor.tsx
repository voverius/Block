import { useTable } from '../lib/sharedLive'
import { useMemo, useState } from 'react'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { useContainers } from '../app'
import { containerPath } from '../lib/tree'
import { rowColor, rowsForPath, sequence, STATUSES, type StatusRow } from '../lib/status'
import {
  BEHAVIOURS,
  behaviourOf,
  itemsInSet,
  occupancy,
  typeOf,
  validateStatuses,
  type Behaviour,
  type Draft,
} from '../lib/statusEdit'
import { Button, Dialog, IconButton, Select } from './controls'
import { ChevronDown, ChevronUp, Plus, Trash2 } from './icons'

const actions = makeActions(store)

/** Status colours to pick from (ClickUp's own set first). */
export const STATUS_SWATCHES = [
  '#6E6E6E',
  '#87909E',
  '#1276E2',
  '#1090E0',
  '#4466FF',
  '#7C4DFF',
  '#64C6A2',
  '#2C8C5E',
  '#008844',
  '#E5A893',
  '#E5A53B',
  '#D33D44',
]

const isCancel = (name: string) => ['cancelled', 'canceled'].includes(name.trim().toLowerCase())

let seed = 0

/**
 * The Statuses editor of a space, folder or list: add, rename, reorder, recolour and remove,
 * each status with what it means (not started, active, completed, closed without completion).
 * Saving an inherited set gives this list its own; its siblings keep theirs.
 */
export function StatusEditor({
  containerId,
  onClose,
}: {
  containerId: string
  onClose: () => void
}) {
  const containers = useContainers()
  const rows = useTable('statuses')
  const items = useTable('items')
  const name = containers.find((c) => c.id === containerId)?.name ?? 'List'
  const shown = useMemo(() => {
    const own = rowsForPath(rows, containerPath(containers, containerId))
    return sequence(own).map((r, i) => ({
      id: (r as StatusRow & { id?: string }).id ?? `builtin-${i}`,
      name: r.name,
      color: r.color ?? STATUSES.find((s) => s.label === r.name)?.color ?? '#87909E',
      type: r.type ?? 'custom',
    }))
  }, [rows, containers, containerId])
  const [edited, setEdited] = useState<Draft[] | null>(null)
  const [removed, setRemoved] = useState<Draft[]>([])
  const [moveTo, setMoveTo] = useState<Record<string, string>>({})
  const [colourOf, setColourOf] = useState<string | null>(null)
  const drafts = edited ?? shown
  const original = shown
  const inSet = useMemo(
    () => itemsInSet(containers, rows, containerId, items),
    [containers, rows, containerId, items],
  )
  const counts = useMemo(() => occupancy(original, inSet), [original, inSet])
  const errors = validateStatuses(drafts)
  const set = (next: Draft[]) => setEdited(next)
  const patch = (id: string, p: Partial<Draft>) =>
    set(drafts.map((d) => (d.id === id ? { ...d, ...p } : d)))
  const move = (i: number, by: number) => {
    const next = [...drafts]
    const [d] = next.splice(i, 1)
    next.splice(i + by, 0, d!)
    set(next)
  }
  const add = () => {
    seed += 1
    set([...drafts, { id: `new-${seed}`, name: '', color: '#87909E', type: 'custom' }])
  }
  const remove = (d: Draft) => {
    const next = drafts.filter((x) => x.id !== d.id)
    set(next)
    if (!d.id.startsWith('new-')) setRemoved([...removed, d])
  }
  /** Tasks in a removed status need a status to move to: the first remaining one by default. */
  const pending = removed.filter((d) => (counts.get(d.name.trim().toLowerCase()) ?? 0) > 0)
  const replacement = (d: Draft) =>
    moveTo[d.id] ?? drafts.find((x) => behaviourOf(x) === 'open')?.id ?? ''
  const save = async () => {
    const replacements: Record<string, string> = {}
    for (const d of pending) replacements[d.id] = replacement(d)
    await actions.saveStatusSet(containerId, drafts, replacements)
    onClose()
  }
  const dirty = edited !== null
  return (
    <Dialog
      title={`Statuses · ${name}`}
      onClose={onClose}
      dirty={dirty}
      className="se-dialog"
      error={errors[0] ?? null}
      primary={{
        label: 'Save',
        onSubmit: () => void save(),
        disabled: !dirty || errors.length > 0,
      }}
    >
      <ul className="se-list" aria-label="Statuses">
        {drafts.map((d, i) => {
          const fixed = isCancel(d.name)
          const n = counts.get(d.name.trim().toLowerCase()) ?? 0
          return (
            <li key={d.id} className="se-row">
              <button
                type="button"
                className="se-dot"
                style={{ background: fixed ? '#D21E24' : d.color }}
                aria-label={`Colour of ${d.name || 'new status'}`}
                disabled={fixed}
                title={fixed ? 'Cancelled is always red' : 'Colour'}
                onClick={() => setColourOf(colourOf === d.id ? null : d.id)}
              />
              <input
                className="ui-input se-name"
                aria-label="Status name"
                value={d.name}
                placeholder="Status name"
                onChange={(e) => patch(d.id, { name: e.target.value })}
              />
              <Select<Behaviour>
                label="Meaning"
                hideLabel
                className="se-kind"
                value={behaviourOf(d)}
                options={BEHAVIOURS.map((b) => ({ value: b.key, label: b.label }))}
                onChange={(b) => patch(d.id, { type: typeOf(b) })}
              />
              <span className="se-tools">
                <span className="se-count" title="Tasks in this status">
                  {n > 0 ? n : ''}
                </span>
                <IconButton
                  label="Move up"
                  icon={<ChevronUp size={16} />}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                />
                <IconButton
                  label="Move down"
                  icon={<ChevronDown size={16} />}
                  disabled={i === drafts.length - 1}
                  onClick={() => move(i, 1)}
                />
                <IconButton
                  label={`Remove ${d.name || 'status'}`}
                  icon={<Trash2 size={16} />}
                  onClick={() => remove(d)}
                />
              </span>
              {colourOf === d.id && (
                <div className="se-swatches" role="group" aria-label="Colour">
                  {STATUS_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`se-swatch${c.toLowerCase() === d.color.toLowerCase() ? ' on' : ''}`}
                      style={{ background: c }}
                      aria-label={c}
                      onClick={() => {
                        patch(d.id, { color: c })
                        setColourOf(null)
                      }}
                    />
                  ))}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <Button icon={<Plus size={16} />} onClick={add} className="se-add">
        Add status
      </Button>
      {pending.map((d) => (
        <div key={d.id} className="se-move" role="group" aria-label={`Move tasks from ${d.name}`}>
          <p>
            {counts.get(d.name.trim().toLowerCase())} task
            {counts.get(d.name.trim().toLowerCase()) === 1 ? '' : 's'} are in “{d.name}”. They move
            to:
          </p>
          <Select
            label="Move to"
            hideLabel
            value={replacement(d)}
            options={drafts
              .filter((x) => x.name.trim())
              .map((x) => ({ value: x.id, label: x.name, dot: rowColor(x) }))}
            onChange={(v) => setMoveTo({ ...moveTo, [d.id]: v })}
          />
        </div>
      ))}
    </Dialog>
  )
}
