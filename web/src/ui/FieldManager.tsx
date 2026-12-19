import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { store } from '../data/store'
import { FIELD_TYPES, newFieldConfig, optionNames, rebuildConfig, ratingMax } from '../lib/fields'
import { uuidv7 } from '../lib/uuid'
import type { FieldDef } from '../lib/types'
import { Draft } from './Draft'
import { Modal } from './Modal'
import { X } from './icons'

interface Props {
  /** The list, folder or space whose fields are managed; null for workspace-wide fields. */
  containerId: string | null
  onClose: () => void
}

const HAS_OPTIONS = new Set(['drop_down', 'labels'])
const typeLabel = (t: string) => FIELD_TYPES.find(([k]) => k === t)?.[1] ?? t

/** Custom Fields manager (list menu): add, rename, edit options and delete field definitions. */
export function FieldManager({ containerId, onClose }: Props) {
  const defs = useLiveQuery(
    async () =>
      (await db.field_defs.toArray()).filter(
        (d) => d.deleted_at === null && d.container_id === containerId,
      ),
    [containerId],
    [],
  )
  const name = useLiveQuery(
    async () => (containerId ? (await db.containers.get(containerId))?.name : 'Workspace'),
    [containerId],
  )
  const [newName, setNewName] = useState('')
  const [type, setType] = useState('text')
  const [options, setOptions] = useState('')
  const [count, setCount] = useState(5)

  const add = async () => {
    if (!newName.trim()) return
    const names = options
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    await store.createFieldDef({
      container_id: containerId,
      name: newName.trim(),
      type,
      config: newFieldConfig(type, names, uuidv7, count),
    })
    setNewName('')
    setOptions('')
  }

  return (
    <Modal title="Custom fields" onClose={onClose}>
      <div className="form">
        <h2>Custom fields{name ? ` · ${name}` : ''}</h2>
        <ul className="plain def-list">
          {defs.map((d) => (
            <DefRow key={d.id} def={d} />
          ))}
          {defs.length === 0 && <li className="muted">No fields yet.</li>}
        </ul>
        <form
          className="def-new"
          onSubmit={(e) => {
            e.preventDefault()
            void add()
          }}
        >
          <h3>New field</h3>
          <input
            aria-label="Field name"
            placeholder="Field name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <select aria-label="Field type" value={type} onChange={(e) => setType(e.target.value)}>
            {FIELD_TYPES.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
          {HAS_OPTIONS.has(type) && (
            <textarea
              aria-label="Options, one per line"
              placeholder="Options, one per line"
              value={options}
              onChange={(e) => setOptions(e.target.value)}
            />
          )}
          {type === 'rating' && (
            <label>
              Maximum
              <input
                type="number"
                min={1}
                max={10}
                aria-label="Rating maximum"
                value={count}
                onChange={(e) => setCount(Math.max(1, Math.min(10, Number(e.target.value) || 5)))}
              />
            </label>
          )}
          <div className="form-actions">
            <button className="btn primary" type="submit" disabled={!newName.trim()}>
              Add field
            </button>
            <span className="spacer" />
            <button className="btn" type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </form>
      </div>
    </Modal>
  )
}

function DefRow({ def }: { def: FieldDef }) {
  const hasOpts = HAS_OPTIONS.has(def.type)
  return (
    <li className="def-row">
      <Draft
        label={`Rename field ${def.name}`}
        className="plain-input grow"
        value={def.name}
        onCommit={(v) => v.trim() && void store.update('field_defs', def.id, { name: v.trim() })}
      />
      <span className="muted small">
        {typeLabel(def.type)}
        {def.type === 'rating' ? ` · ${ratingMax(def)}` : ''}
      </span>
      <button
        className="icon-btn"
        aria-label={`Delete field ${def.name}`}
        onClick={() => void store.remove('field_defs', def.id)}
      >
        <X size={13} />
      </button>
      {hasOpts && (
        <Draft
          multiline
          label={`Options of ${def.name}`}
          className="def-opts"
          value={optionNames(def).join('\n')}
          onCommit={(v) =>
            void store.update('field_defs', def.id, {
              config: rebuildConfig(
                def,
                v
                  .split('\n')
                  .map((s) => s.trim())
                  .filter(Boolean),
                uuidv7,
              ),
            })
          }
        />
      )}
    </li>
  )
}
