import { useMemo, useState } from 'react'
import { buildContainerTree, descendantIds, type ContainerNode } from '../lib/tree'
import { store } from '../data/store'
import { usePersisted, useContainers } from '../app'
import { Modal } from './Modal'

interface Props {
  selected: string | null
  onSelect: (id: string) => void
}

type Dialog = { mode: 'create'; parentId: string | null } | { mode: 'edit'; id: string } | null

export function Sidebar({ selected, onSelect }: Props) {
  const containers = useContainers()
  const [showArchived, setShowArchived] = usePersisted('block.showArchived', false)
  const [collapsed, setCollapsed] = usePersisted<string[]>('block.collapsed', [])
  const [dialog, setDialog] = useState<Dialog>(null)
  const tree = useMemo(
    () => buildContainerTree(containers, showArchived), [containers, showArchived],
  )
  const toggle = (id: string) =>
    setCollapsed(collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id])

  const renderNode = (n: ContainerNode, depth: number) => {
    const c = n.container
    const isSpace = c.parent_id === null
    const open = !collapsed.includes(c.id)
    return (
      <li key={c.id}>
        <div className={`row${selected === c.id ? ' active' : ''}${c.archived ? ' archived' : ''}`}
          style={{ paddingLeft: 6 + depth * 14 }}>
          <button className="icon-btn caret" onClick={() => toggle(c.id)}
            aria-label={open ? `Collapse ${c.name}` : `Expand ${c.name}`}
            aria-expanded={open} disabled={!n.children.length}>
            {n.children.length ? (open ? '▾' : '▸') : ''}
          </button>
          <button className="row-main" onClick={() => onSelect(c.id)}>
            {isSpace ? (
              <span className="avatar" style={{ background: c.color ?? '#6b7280' }}>
                {c.name.slice(0, 1).toUpperCase()}
              </span>
            ) : (
              <span className="glyph" aria-hidden>{n.children.length ? '▤' : '≡'}</span>
            )}
            <span className="name">{c.name}</span>
          </button>
          <span className="row-actions">
            <button className="icon-btn" aria-label={`Add inside ${c.name}`}
              onClick={() => setDialog({ mode: 'create', parentId: c.id })}>+</button>
            <button className="icon-btn" aria-label={`Edit ${c.name}`}
              onClick={() => setDialog({ mode: 'edit', id: c.id })}>⋯</button>
          </span>
        </div>
        {open && n.children.length > 0 && (
          <ul>{n.children.map((k) => renderNode(k, depth + 1))}</ul>
        )}
      </li>
    )
  }

  return (
    <nav className="sidebar" aria-label="Spaces">
      <div className="side-head">
        <span>Spaces</span>
        <button className="icon-btn" aria-label="New space"
          onClick={() => setDialog({ mode: 'create', parentId: null })}>+</button>
      </div>
      <ul className="tree">{tree.map((n) => renderNode(n, 0))}</ul>
      {!tree.length && <p className="muted pad">Create a space to start.</p>}
      <label className="side-foot">
        <input type="checkbox" checked={showArchived}
          onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
      </label>
      {dialog && (
        <ContainerDialog dialog={dialog} onClose={() => setDialog(null)}
          onCreated={(id) => onSelect(id)} />
      )}
    </nav>
  )
}

const PALETTE = ['#12a594', '#6347ea', '#ffc53d', '#e5484d', '#3e63dd', '#f76b15', '#30a46c']

function ContainerDialog({ dialog, onClose, onCreated }: {
  dialog: NonNullable<Dialog>; onClose: () => void; onCreated: (id: string) => void
}) {
  const containers = useContainers().filter((c) => c.deleted_at === null)
  const editing = dialog.mode === 'edit' ? containers.find((c) => c.id === dialog.id) : undefined
  const [name, setName] = useState(editing?.name ?? '')
  const [color, setColor] = useState(editing?.color ?? PALETTE[containers.length % PALETTE.length]!)
  const [parent, setParent] = useState<string>(
    editing ? (editing.parent_id ?? '') : dialog.mode === 'create' ? (dialog.parentId ?? '') : '',
  )
  const blocked = editing ? descendantIds(containers, editing.id).add(editing.id) : new Set<string>()
  const isSpace = parent === ''
  const label = (id: string): string => {
    const c = containers.find((x) => x.id === id)
    return c ? (c.parent_id ? `${label(c.parent_id)} / ${c.name}` : c.name) : ''
  }

  const save = async () => {
    const n = name.trim()
    if (!n) return
    if (editing) {
      await store.update('containers', editing.id, {
        name: n, parent_id: parent || null, color: isSpace ? color : editing.color,
      })
    } else {
      const c = await store.createContainer({ name: n, parent_id: parent || null, color })
      onCreated(c.id)
    }
    onClose()
  }
  const archive = async () => {
    if (!editing) return
    await store.update('containers', editing.id, { archived: editing.archived ? 0 : 1 })
    onClose()
  }

  return (
    <Modal title={editing ? 'Edit container' : 'New container'} onClose={onClose}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <h2>{editing ? 'Edit container' : parent ? 'New folder or list' : 'New space'}</h2>
        <label>Name
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
        </label>
        {isSpace && (
          <fieldset>
            <legend>Colour</legend>
            <div className="swatches">
              {PALETTE.map((p) => (
                <button type="button" key={p} aria-label={`Colour ${p}`} className="swatch"
                  aria-pressed={color === p} style={{ background: p }} onClick={() => setColor(p)} />
              ))}
              <input type="color" aria-label="Custom colour" value={color}
                onChange={(e) => setColor(e.target.value)} />
            </div>
          </fieldset>
        )}
        <label>Inside
          <select value={parent} onChange={(e) => setParent(e.target.value)}>
            <option value="">Top level (space)</option>
            {containers.filter((c) => !blocked.has(c.id))
              .sort((a, b) => label(a.id).localeCompare(label(b.id)))
              .map((c) => <option key={c.id} value={c.id}>{label(c.id)}</option>)}
          </select>
        </label>
        <div className="form-actions">
          {editing && (
            <button type="button" className="btn" onClick={() => void archive()}>
              {editing.archived ? 'Unarchive' : 'Archive'}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">Save</button>
        </div>
      </form>
    </Modal>
  )
}
