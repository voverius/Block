import { useMemo, useState, type DragEvent } from 'react'
import {
  buildContainerTree, containerLabel, descendantIds, liveContainerIds, openCounts, planMove,
  type ContainerNode, type DropPlace,
} from '../lib/tree'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { usePersisted, useContainers, useItems } from '../app'
import type { Container } from '../lib/types'
import { ContextMenu, Picker, type MenuItem } from './ContextMenu'

interface Props {
  selected: string | null
  onSelect: (id: string | null) => void
}

const PALETTE = ['#12a594', '#6347ea', '#ffc53d', '#e5484d', '#3e63dd', '#f76b15', '#30a46c', '#d6409f']
const actions = makeActions(store)

type Adding = { parentId: string | null; kind: 'space' | 'folder' | 'list' }
type Menu = { id: string; x: number; y: number } | { id: null; x: number; y: number; add: string }
type Move = { id: string; x: number; y: number }
type Drop = { id: string; place: DropPlace } | null

const kindOf = (c: Container, hasKids: boolean) =>
  c.parent_id === null ? 'space' : (c.source_kind ?? (hasKids ? 'folder' : 'list'))

export function Sidebar({ selected, onSelect }: Props) {
  const containers = useContainers()
  const items = useItems()
  const [showArchived, setShowArchived] = usePersisted('block.showArchived', false)
  const [collapsed, setCollapsed] = usePersisted<string[]>('block.collapsed', [])
  const [favs, setFavs] = usePersisted<string[]>('block.favorites', [])
  const [favOpen, setFavOpen] = usePersisted('block.favOpen', true)
  const [menu, setMenu] = useState<Menu | null>(null)
  const [moving, setMoving] = useState<Move | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [adding, setAdding] = useState<Adding | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [drop, setDrop] = useState<Drop>(null)

  const tree = useMemo(
    () => buildContainerTree(containers, showArchived), [containers, showArchived],
  )
  const counts = useMemo(() => openCounts(items), [items])
  const live = useMemo(() => {
    const ok = liveContainerIds(containers)
    return containers.filter((c) => ok.has(c.id))
  }, [containers])
  const favRows = favs.map((id) => live.find((c) => c.id === id)).filter((c): c is Container => !!c)

  const setOpen = (id: string, open: boolean) => {
    const has = collapsed.includes(id)
    if (open && has) setCollapsed(collapsed.filter((c) => c !== id))
    if (!open && !has) setCollapsed([...collapsed, id])
  }
  const toggleFav = (id: string) =>
    setFavs(favs.includes(id) ? favs.filter((f) => f !== id) : [...favs, id])

  const startAdd = (a: Adding) => {
    if (a.parentId) setOpen(a.parentId, true)
    setAdding(a)
  }
  const commitAdd = async (name: string) => {
    const a = adding
    setAdding(null)
    const n = name.trim()
    if (!a || !n) return
    if (a.kind === 'space') {
      const c = await store.createContainer({
        name: n, parent_id: null, color: PALETTE[live.filter((x) => !x.parent_id).length % PALETTE.length],
      })
      onSelect(c.id)
    } else {
      const c = await actions.createChild(a.parentId!, n, a.kind)
      onSelect(c.id)
    }
  }

  const menuItems = (c: Container): MenuItem[] => {
    const hasKids = live.some((x) => x.parent_id === c.id)
    const isSpace = c.parent_id === null
    return [
      { label: favs.includes(c.id) ? 'Remove from favorites' : 'Add to favorites',
        onClick: () => toggleFav(c.id) },
      { label: 'Rename', onClick: () => setRenaming(c.id) },
      { label: 'Create list', onClick: () => startAdd({ parentId: c.id, kind: 'list' }) },
      { label: 'Create folder', onClick: () => startAdd({ parentId: c.id, kind: 'folder' }) },
      { label: 'Color & Icon', children: PALETTE.map((p) => ({
        label: p, dot: p, onClick: () => void actions.recolor(c.id, p),
      })) },
      ...(isSpace ? [] : [{ label: 'Move to…', onClick: () => setMoving({ id: c.id, x: menu?.x ?? 0,
        y: menu?.y ?? 0 }) }]),
      { label: 'Duplicate', onClick: () => void actions.duplicateContainer(c.id) },
      { label: c.archived ? 'Unarchive' : 'Archive', sep: true,
        onClick: () => void actions.setArchived(c.id, !c.archived) },
      { label: hasKids ? 'Delete with contents' : 'Delete', danger: true,
        onClick: () => void actions.deleteContainer(c.id) },
    ]
  }

  const zone = (e: DragEvent, h: number): DropPlace => {
    const y = e.nativeEvent.offsetY / h
    return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside'
  }
  const onDragOver = (e: DragEvent, id: string) => {
    if (!dragId || dragId === id) return
    const h = (e.currentTarget as HTMLElement).clientHeight || 30
    const first = zone(e, h)
    const alt: DropPlace = e.nativeEvent.offsetY / h < 0.5 ? 'before' : 'after'
    const place = [first, alt].find((p) => planMove(live, dragId, id, p) !== null)
    if (!place) { setDrop(null); return }
    e.preventDefault()
    setDrop({ id, place })
  }
  const onDropRow = (e: DragEvent) => {
    e.preventDefault()
    if (dragId && drop) {
      void actions.moveContainer(dragId, drop.id, drop.place)
      if (drop.place === 'inside') setOpen(drop.id, true)
    }
    setDragId(null)
    setDrop(null)
  }

  const addRow = (parentId: string | null, depth: number) =>
    adding && adding.parentId === parentId && (
      <li key="adding" className="row adding" style={{ paddingLeft: 26 + depth * 14 }}>
        <input autoFocus aria-label={`New ${adding.kind} name`} placeholder={`${adding.kind} name`}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.stopPropagation(); setAdding(null) }
            if (e.key === 'Enter') void commitAdd(e.currentTarget.value)
          }}
          onBlur={(e) => void commitAdd(e.currentTarget.value)} />
      </li>
    )

  const renderRow = (c: Container, kids: number, depth: number, fav = false) => {
    const kind = kindOf(c, kids > 0)
    const open = !collapsed.includes(c.id)
    const count = counts.get(c.id)
    const cls = `row${selected === c.id ? ' active' : ''}${c.archived ? ' archived' : ''}` +
      `${drop?.id === c.id && !fav ? ` drop-${drop.place}` : ''}${dragId === c.id ? ' dragging' : ''}`
    return (
      <div className={cls} style={{ paddingLeft: 6 + depth * 14 }} draggable={!fav && renaming !== c.id}
        onDragStart={(e) => { setDragId(c.id); e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', c.id) }}
        onDragEnd={() => { setDragId(null); setDrop(null) }}
        onDragOver={fav ? undefined : (e) => onDragOver(e, c.id)} onDrop={fav ? undefined : onDropRow}
        onContextMenu={(e) => { e.preventDefault(); setMenu({ id: c.id, x: e.clientX, y: e.clientY }) }}>
        <button className="icon-btn caret" onClick={() => setOpen(c.id, !open)}
          aria-label={open ? `Collapse ${c.name}` : `Expand ${c.name}`}
          aria-expanded={open} disabled={!kids || fav}>
          {kids && !fav ? (open ? '▾' : '▸') : ''}
        </button>
        {renaming === c.id ? (
          <input className="rename" autoFocus aria-label={`Rename ${c.name}`} defaultValue={c.name}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null) }
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
            onBlur={(e) => { setRenaming(null); void actions.renameContainer(c.id, e.currentTarget.value) }} />
        ) : (
          <button className="row-main" onClick={() => {
            onSelect(c.id)
            if (kids && !open && !fav) setOpen(c.id, true)
          }}>
            {kind === 'space' ? (
              <span className="avatar" style={{ background: c.color ?? '#6b7280' }}>
                {c.name.slice(0, 1).toUpperCase()}
              </span>
            ) : (
              <span className="glyph" aria-hidden style={{ color: c.color ?? undefined }}>
                {kind === 'folder' ? '▤' : '≡'}
              </span>
            )}
            <span className="name">{c.name}</span>
            {count !== undefined && <span className="count">{count}</span>}
          </button>
        )}
        <span className="row-actions">
          <button className="icon-btn" aria-label={`Add inside ${c.name}`} onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenu({ id: null, x: r.left, y: r.bottom + 2, add: c.id })
          }}>+</button>
          <button className="icon-btn" aria-label={`Actions for ${c.name}`} onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setMenu({ id: c.id, x: r.left, y: r.bottom + 2 })
          }}>⋯</button>
        </span>
      </div>
    )
  }

  const renderNode = (n: ContainerNode, depth: number) => {
    const c = n.container
    const open = !collapsed.includes(c.id)
    return (
      <li key={c.id}>
        {renderRow(c, n.children.length, depth)}
        {open && (n.children.length > 0 || adding?.parentId === c.id) && (
          <ul>
            {n.children.map((k) => renderNode(k, depth + 1))}
            {addRow(c.id, depth + 1)}
          </ul>
        )}
      </li>
    )
  }

  const menuTarget = menu?.id ? live.find((c) => c.id === menu.id) : undefined
  const addTarget = menu && menu.id === null ? live.find((c) => c.id === menu.add) : undefined
  const blocked = moving ? descendantIds(live, moving.id).add(moving.id) : new Set<string>()
  const moveOptions = live.filter((c) => !blocked.has(c.id) && !c.archived)

  return (
    <nav className="sidebar" aria-label="Spaces">
      <button className={`row all${selected === null ? ' active' : ''}`}
        onClick={() => onSelect(null)}>
        <span className="glyph" aria-hidden>◫</span><span className="name">All tasks</span>
      </button>
      {favRows.length > 0 && (
        <section aria-label="Favorites">
          <button className="side-cap" aria-expanded={favOpen} onClick={() => setFavOpen(!favOpen)}>
            <span aria-hidden>{favOpen ? '▾' : '▸'}</span> Favorites
          </button>
          {favOpen && <ul className="tree">
            {favRows.map((c) => <li key={c.id}>{renderRow(c, 0, 0, true)}</li>)}
          </ul>}
        </section>
      )}
      <div className="side-head">
        <span className="side-cap plain">Spaces</span>
        <button className="icon-btn" aria-label="New space"
          onClick={() => startAdd({ parentId: null, kind: 'space' })}>+</button>
      </div>
      <ul className="tree">
        {tree.map((n) => renderNode(n, 0))}
        {addRow(null, 0)}
      </ul>
      {!tree.length && !adding && <p className="muted pad">Create a space to start.</p>}
      <label className="side-foot">
        <input type="checkbox" checked={showArchived}
          onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
      </label>
      {menu && menuTarget && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems(menuTarget)} onClose={() => setMenu(null)} />
      )}
      {menu && addTarget && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
          { label: 'List', onClick: () => startAdd({ parentId: addTarget.id, kind: 'list' }) },
          { label: 'Folder', onClick: () => startAdd({ parentId: addTarget.id, kind: 'folder' }) },
        ]} />
      )}
      {moving && (
        <Picker<Container> x={moving.x} y={moving.y} title="Move to" options={moveOptions}
          label={(c) => containerLabel(live, c.id)} dot={(c) => c.color ?? undefined}
          onClose={() => setMoving(null)}
          onPick={(c) => void actions.moveContainer(moving.id, c.id, 'inside')} />
      )}
    </nav>
  )
}
