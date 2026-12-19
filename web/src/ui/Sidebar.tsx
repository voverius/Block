import { useMemo, useState, type DragEvent } from 'react'
import { isTouch } from '../lib/touch'
import {
  buildContainerTree,
  canCreate,
  containerContents,
  containerKind,
  containerLabel,
  descendantIds,
  liveContainerIds,
  openCounts,
  planMove,
  type ContainerNode,
  type DropPlace,
} from '../lib/tree'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { usePersisted, useContainers, useItems } from '../app'
import type { Container } from '../lib/types'
import { ContextMenu, Picker, type MenuItem } from './ContextMenu'
import { Modal } from './Modal'
import {
  Caret,
  ChevronDown,
  Ellipsis,
  Filter,
  Folder,
  ListChecks,
  ListTodo,
  PanelLeftClose,
  Plus,
  Star,
} from './icons'

interface Props {
  selected: string | null
  onSelect: (id: string | null) => void
  onCollapse?: () => void
}

/** Space badge: a rounded colour tile with the space's initial. */
export function SpaceAvatar({ space, size = 20 }: { space: Container; size?: number }) {
  return (
    <span
      className="avatar"
      style={{
        background: space.color ?? '#6b7280',
        width: size,
        height: size,
        fontSize: size * 0.6,
      }}
      aria-hidden
    >
      {space.name.slice(0, 1).toUpperCase()}
    </span>
  )
}

const PALETTE = [
  '#12a594',
  '#6347ea',
  '#ffc53d',
  '#e5484d',
  '#3e63dd',
  '#f76b15',
  '#30a46c',
  '#d6409f',
]
const actions = makeActions(store)

type Adding = { parentId: string | null; kind: 'space' | 'folder' | 'list' }
type Menu = { id: string; x: number; y: number } | { id: null; x: number; y: number; add: string }
type Move = { id: string; x: number; y: number }
type Drop = { id: string; place: DropPlace } | null

type Deleting = { id: string; name: string; folders: number; lists: number; tasks: number }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** "2 folders, 5 lists and 130 tasks", leaving out what is zero. */
const describeContents = (d: Deleting) => {
  const parts = [
    d.folders && plural(d.folders, 'folder'),
    d.lists && plural(d.lists, 'list'),
    d.tasks && plural(d.tasks, 'task'),
  ].filter(Boolean)
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]
}

export function Sidebar({ selected, onSelect, onCollapse }: Props) {
  const containers = useContainers()
  const items = useItems()
  const [showArchived, setShowArchived] = usePersisted('block.showArchived', false)
  const [expanded, setExpanded] = usePersisted<string[]>('block.expanded', [])
  const [favs, setFavs] = usePersisted<string[]>('block.favorites', [])
  const [favOpen, setFavOpen] = usePersisted('block.favOpen', true)
  const [menu, setMenu] = useState<Menu | null>(null)
  const [moving, setMoving] = useState<Move | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [adding, setAdding] = useState<Adding | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [drop, setDrop] = useState<Drop>(null)
  const [deleting, setDeleting] = useState<Deleting | null>(null)

  const tree = useMemo(
    () => buildContainerTree(containers, showArchived),
    [containers, showArchived],
  )
  const counts = useMemo(() => openCounts(items), [items])
  const live = useMemo(() => {
    const ok = liveContainerIds(containers)
    return containers.filter((c) => ok.has(c.id))
  }, [containers])
  const favRows = favs.map((id) => live.find((c) => c.id === id)).filter((c): c is Container => !!c)

  const setOpen = (id: string, open: boolean) => {
    const has = expanded.includes(id)
    if (!open && has) setExpanded(expanded.filter((c) => c !== id))
    if (open && !has) setExpanded([...expanded, id])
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
        name: n,
        parent_id: null,
        color: PALETTE[live.filter((x) => !x.parent_id).length % PALETTE.length],
      })
      onSelect(c.id)
    } else {
      const c = await actions.createChild(a.parentId!, n, a.kind)
      onSelect(c.id)
    }
  }

  const askDelete = (c: Container) => {
    const contents = containerContents(live, items, c.id)
    if (contents.folders + contents.lists + contents.tasks === 0) {
      void actions.deleteContainer(c.id)
    } else setDeleting({ id: c.id, name: c.name, ...contents })
  }

  const menuItems = (c: Container): MenuItem[] => {
    const hasKids = live.some((x) => x.parent_id === c.id)
    const isSpace = c.parent_id === null
    const kind = containerKind(c, hasKids)
    return [
      {
        label: favs.includes(c.id) ? 'Remove from favorites' : 'Add to favorites',
        onClick: () => toggleFav(c.id),
      },
      { label: 'Rename', onClick: () => setRenaming(c.id) },
      ...(canCreate(kind, 'list')
        ? [{ label: 'Create list', onClick: () => startAdd({ parentId: c.id, kind: 'list' }) }]
        : []),
      ...(canCreate(kind, 'folder')
        ? [{ label: 'Create folder', onClick: () => startAdd({ parentId: c.id, kind: 'folder' }) }]
        : []),
      {
        label: 'Color & Icon',
        children: PALETTE.map((p) => ({
          label: p,
          dot: p,
          onClick: () => void actions.recolor(c.id, p),
        })),
      },
      ...(isSpace
        ? []
        : [
            {
              label: 'Move to…',
              onClick: () => setMoving({ id: c.id, x: menu?.x ?? 0, y: menu?.y ?? 0 }),
            },
          ]),
      { label: 'Duplicate', onClick: () => void actions.duplicateContainer(c.id) },
      {
        label: c.archived ? 'Unarchive' : 'Archive',
        sep: true,
        onClick: () => void actions.setArchived(c.id, !c.archived),
      },
      {
        label: hasKids ? 'Delete with contents' : 'Delete',
        danger: true,
        onClick: () => askDelete(c),
      },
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
    if (!place) {
      setDrop(null)
      return
    }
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
    adding &&
    adding.parentId === parentId && (
      <li key="adding" className="row adding" style={{ paddingLeft: 8 + depth * 16 }}>
        <input
          autoFocus
          aria-label={`New ${adding.kind} name`}
          placeholder={`${adding.kind} name`}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              setAdding(null)
            }
            if (e.key === 'Enter') void commitAdd(e.currentTarget.value)
          }}
          onBlur={(e) => void commitAdd(e.currentTarget.value)}
        />
      </li>
    )

  const renderRow = (c: Container, kids: number, depth: number, fav = false) => {
    const kind = containerKind(c, kids > 0)
    const open = expanded.includes(c.id)
    const count = counts.get(c.id)
    const canOpen = kids > 0 && !fav
    const space = kind === 'space' ? c : live.find((x) => x.id === spaceIdOf(c))
    const cls =
      `row${selected === c.id ? ' active' : ''}${c.archived ? ' archived' : ''}` +
      `${canOpen ? ' expandable' : ''}` +
      `${drop?.id === c.id && !fav ? ` drop-${drop.place}` : ''}` +
      `${dragId === c.id ? ' dragging' : ''}`
    const icon =
      kind === 'space' ? (
        <SpaceAvatar space={c} />
      ) : kind === 'folder' ? (
        <Folder size={16} className="row-ico" />
      ) : (
        <ListChecks
          size={16}
          className="row-ico"
          style={{ color: c.color ?? space?.color ?? undefined }}
        />
      )
    return (
      <div
        className={cls}
        style={{ paddingLeft: 8 + depth * 16 }}
        draggable={!fav && renaming !== c.id}
        onDragStart={(e) => {
          setDragId(c.id)
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', c.id)
        }}
        onDragEnd={() => {
          setDragId(null)
          setDrop(null)
        }}
        onDragOver={fav ? undefined : (e) => onDragOver(e, c.id)}
        onDrop={fav ? undefined : onDropRow}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ id: c.id, x: e.clientX, y: e.clientY })
        }}
      >
        <span className="row-lead">
          {icon}
          {canOpen && (
            <button
              className="caret"
              onClick={() => setOpen(c.id, !open)}
              aria-label={open ? `Collapse ${c.name}` : `Expand ${c.name}`}
              aria-expanded={open}
            >
              <Caret open={open} />
            </button>
          )}
        </span>
        {renaming === c.id ? (
          <input
            className="rename"
            autoFocus
            aria-label={`Rename ${c.name}`}
            defaultValue={c.name}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setRenaming(null)
              }
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
            onBlur={(e) => {
              setRenaming(null)
              void actions.renameContainer(c.id, e.currentTarget.value)
            }}
          />
        ) : (
          <button
            className="row-main"
            onClick={() => {
              onSelect(c.id)
              if (canOpen && !open) setOpen(c.id, true)
            }}
          >
            <span className="name">{c.name}</span>
            {fav && space && space.id !== c.id && <span className="row-hint">{space.name}</span>}
            {count !== undefined && <span className="count">{count}</span>}
          </button>
        )}
        <span className="row-actions">
          <button
            className="icon-btn"
            aria-label={`Actions for ${c.name}`}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setMenu({ id: c.id, x: r.left, y: r.bottom + 2 })
            }}
          >
            <Ellipsis size={16} />
          </button>
          {!fav && kind !== 'list' && (
            <button
              className="icon-btn"
              aria-label={`Add inside ${c.name}`}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setMenu({ id: null, x: r.left, y: r.bottom + 2, add: c.id })
              }}
            >
              <Plus size={16} />
            </button>
          )}
        </span>
      </div>
    )
  }

  const spaceIdOf = (c: Container) => {
    let cur: Container | undefined = c
    while (cur?.parent_id) cur = live.find((x) => x.id === cur!.parent_id)
    return cur?.id
  }

  const renderNode = (n: ContainerNode, depth: number) => {
    const c = n.container
    const open = expanded.includes(c.id)
    return (
      <li key={c.id}>
        {renderRow(c, n.children.length, depth)}
        {(open || adding?.parentId === c.id) &&
          (n.children.length > 0 || adding?.parentId === c.id) && (
            <ul className="branch" style={{ ['--guide' as string]: `${18 + depth * 16}px` }}>
              {n.children.map((k) => renderNode(k, depth + 1))}
              {addRow(c.id, depth + 1)}
            </ul>
          )}
      </li>
    )
  }

  const menuTarget = menu?.id ? live.find((c) => c.id === menu.id) : undefined
  const addTarget = menu && menu.id === null ? live.find((c) => c.id === menu.add) : undefined
  const addKind = addTarget
    ? containerKind(
        addTarget,
        live.some((x) => x.parent_id === addTarget.id),
      )
    : 'space'
  const blocked = moving ? descendantIds(live, moving.id).add(moving.id) : new Set<string>()
  const moveOptions = live.filter((c) => !blocked.has(c.id) && !c.archived)

  return (
    <nav className="sidebar" aria-label="Spaces">
      <header className="side-head">
        <h2>Home</h2>
        <span className="side-tools">
          <button
            className={`icon-btn${showArchived ? ' on' : ''}`}
            aria-pressed={showArchived}
            aria-label="Show archived"
            title={showArchived ? 'Hide archived' : 'Show archived'}
            onClick={() => setShowArchived(!showArchived)}
          >
            <Filter size={16} />
          </button>
          {onCollapse && (
            <button
              className="icon-btn"
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              onClick={onCollapse}
            >
              <PanelLeftClose size={16} />
            </button>
          )}
        </span>
        <span className="split-add">
          <button
            aria-label="New space"
            title="New space"
            onClick={() => startAdd({ parentId: null, kind: 'space' })}
          >
            <Plus size={16} />
          </button>
          <button
            aria-label="Create"
            title="Create"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              const first = tree[0]?.container
              if (first) setMenu({ id: null, x: r.left - 120, y: r.bottom + 4, add: first.id })
            }}
          >
            <ChevronDown size={14} />
          </button>
        </span>
      </header>
      <div className="side-scroll">
        <ul className="home-list">
          <li>
            <button
              className={`row home${selected === null ? ' active' : ''}`}
              onClick={() => onSelect(null)}
            >
              <span className="row-lead">
                <ListTodo size={16} className="row-ico" />
              </span>
              <span className="name">All Tasks</span>
            </button>
          </li>
        </ul>
        <hr className="side-sep" />
        <section aria-label="Favorites">
          <button className="side-cap" aria-expanded={favOpen} onClick={() => setFavOpen(!favOpen)}>
            Favorites <Caret size={8} open={favOpen} />
          </button>
          {favOpen && (
            <ul className="tree">
              {favRows.map((c) => (
                <li key={c.id}>{renderRow(c, 0, 0, true)}</li>
              ))}
              {favRows.length === 0 && (
                <li className="side-empty">
                  <Star size={14} /> {isTouch() ? 'Long-press' : 'Right-click'} a list to add it
                </li>
              )}
            </ul>
          )}
        </section>
        <div className="side-cap-row">
          <span className="side-cap plain">Spaces</span>
          <button
            className="cap-add"
            aria-label="New space"
            title="New space"
            onClick={() => startAdd({ parentId: null, kind: 'space' })}
          >
            <Plus size={14} />
          </button>
        </div>
        <ul className="tree">
          {tree.map((n) => renderNode(n, 0))}
          {addRow(null, 0)}
          {!adding && (
            <li>
              <button
                className="row new-space"
                onClick={() => startAdd({ parentId: null, kind: 'space' })}
              >
                <span className="row-lead">
                  <Plus size={16} />
                </span>
                <span className="name">New Space</span>
              </button>
            </li>
          )}
        </ul>
      </div>
      {menu && menuTarget && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems(menuTarget)}
          onClose={() => setMenu(null)}
        />
      )}
      {menu && addTarget && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: 'List', onClick: () => startAdd({ parentId: addTarget.id, kind: 'list' }) },
            ...(canCreate(addKind, 'folder')
              ? [
                  {
                    label: 'Folder',
                    onClick: () => startAdd({ parentId: addTarget.id, kind: 'folder' }),
                  },
                ]
              : []),
          ]}
        />
      )}
      {deleting && (
        <Modal title="Delete" onClose={() => setDeleting(null)}>
          <div className="form">
            <h2>Delete {deleting.name}?</h2>
            <p>
              This also deletes {describeContents(deleting)}. You can undo it right after with
              Ctrl+Z.
            </p>
            <div className="rec-row">
              <button type="button" className="btn" onClick={() => setDeleting(null)}>
                Cancel
              </button>
              <span className="spacer" />
              <button
                type="button"
                className="btn primary"
                autoFocus
                onClick={() => {
                  void actions.deleteContainer(deleting.id)
                  setDeleting(null)
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </Modal>
      )}
      {moving && (
        <Picker<Container>
          x={moving.x}
          y={moving.y}
          title="Move to"
          options={moveOptions}
          label={(c) => containerLabel(live, c.id)}
          dot={(c) => c.color ?? undefined}
          onClose={() => setMoving(null)}
          onPick={(c) => void actions.moveContainer(moving.id, c.id, 'inside')}
        />
      )}
    </nav>
  )
}
