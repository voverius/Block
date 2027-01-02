import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
} from 'react'
import {
  Book,
  Briefcase,
  Camera,
  Code,
  Dumbbell,
  Flag,
  Heart,
  House,
  Music,
  Plane,
  Rocket,
  ShoppingCart,
  Star,
  Wrench,
} from 'lucide-react'
import {
  buildContainerTree,
  canCreate,
  containerContents,
  containerKind,
  containerPath,
  hasSpaces,
  liveContainerIds,
  planMove,
  type ContainerNode,
  type DropPlace,
} from '../lib/tree'
import { FIXED_NAMES, fixedRanks } from '../lib/fixedLists'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { usePersisted, useContainers, useItems, useKnownContainers } from '../app'
import { takeNewSpace } from '../lib/newSpace'
import type { Container } from '../lib/types'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { pillColors } from './controls/contrast'
import { Button, ConfirmDialog } from './controls'
import { isTouch } from '../lib/touch'
import { StatusEditor } from './StatusEditor'
import { Caret, Ellipsis, Folder, ListChecks, Lock, PanelLeftClose, Plus } from './icons'

interface Props {
  selected: string | null
  onSelect: (id: string) => void
  onCollapse?: () => void
}

/** Space badge: a rounded colour tile with the space's initial. */
export function SpaceAvatar({ space, size = 20 }: { space: Container; size?: number }) {
  // The letter keeps 4.5:1 on any space colour (dark text on light colours).
  const tile = pillColors(space.color ?? '#6b7280')
  return (
    <span
      className="avatar"
      style={{
        background: tile.fill,
        color: tile.text,
        width: size,
        height: size,
        // The type scale's sizes only: 12px on the 20px tile, 11px on smaller ones.
        fontSize: size >= 20 ? 'var(--fs-secondary)' : 'var(--fs-caption)',
      }}
      aria-hidden
    >
      {space.name.slice(0, 1).toUpperCase()}
    </span>
  )
}

/** Location colours: swatches with names (tooltips and screen readers), never hex codes. */
export const SWATCHES: [string, string][] = [
  ['Purple', '#7c4dff'],
  ['Lavender', '#7b68ee'],
  ['Blue', '#3e63dd'],
  ['Cyan', '#00a2c7'],
  ['Teal', '#12a594'],
  ['Green', '#2ecd6f'],
  ['Yellow', '#f9d900'],
  ['Amber', '#fcb410'],
  ['Red', '#e5484d'],
  ['Pink', '#d6409f'],
  ['Taupe', '#aa8d80'],
  ['Brown', '#a18072'],
]
const PALETTE = SWATCHES.map(([, hex]) => hex)

/** Icons a list or folder can take instead of its default one, by stored name. */
export const ICONS: [string, string, (p: { size: number; style?: CSSProperties }) => ReactNode][] =
  [
    ['star', 'Star', (p) => <Star {...p} />],
    ['heart', 'Heart', (p) => <Heart {...p} />],
    ['rocket', 'Rocket', (p) => <Rocket {...p} />],
    ['briefcase', 'Briefcase', (p) => <Briefcase {...p} />],
    ['book', 'Book', (p) => <Book {...p} />],
    ['code', 'Code', (p) => <Code {...p} />],
    ['dumbbell', 'Dumbbell', (p) => <Dumbbell {...p} />],
    ['house', 'House', (p) => <House {...p} />],
    ['music', 'Music', (p) => <Music {...p} />],
    ['camera', 'Camera', (p) => <Camera {...p} />],
    ['plane', 'Plane', (p) => <Plane {...p} />],
    ['cart', 'Cart', (p) => <ShoppingCart {...p} />],
    ['wrench', 'Wrench', (p) => <Wrench {...p} />],
    ['flag', 'Flag', (p) => <Flag {...p} />],
    ['folder', 'Folder', (p) => <Folder {...p} />],
    ['list', 'List', (p) => <ListChecks {...p} />],
  ]

/** The icon of a list or folder: its chosen one, else the default for its kind. */
export function LocationIcon({
  c,
  kind,
  color,
  size = 16,
}: {
  c: Container
  kind: 'folder' | 'list'
  color?: string | null
  size?: number
}) {
  const style = { color: color ?? undefined }
  const chosen = ICONS.find(([k]) => k === c.icon)
  if (chosen) return <span className="row-ico">{chosen[2]({ size, style })}</span>
  return kind === 'folder' ? (
    <Folder size={size} className="row-ico" style={style} />
  ) : (
    <ListChecks size={size} className="row-ico" style={style} />
  )
}
const actions = makeActions(store)

type Adding = { parentId: string | null; kind: 'space' | 'folder' | 'list' }
type Menu = { id: string; x: number; y: number } | { id: null; x: number; y: number; add: string }
type Drop = { id: string; place: DropPlace } | null

type Deleting = { id: string; name: string; folders: number; lists: number; tasks: number }

const FIXED_NOTE = `Every space has ${FIXED_NAMES.join(' and ')}`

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
  const [expanded, setExpanded] = usePersisted<string[]>('block.expanded', [])
  const [menu, setMenu] = useState<Menu | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [adding, setAdding] = useState<Adding | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [drop, setDrop] = useState<Drop>(null)
  const [deleting, setDeleting] = useState<Deleting | null>(null)
  const [statusesOf, setStatusesOf] = useState<string | null>(null)
  const known = useKnownContainers()
  // Asked for on another page: taken when the tree appears.
  useEffect(() => {
    if (takeNewSpace()) setAdding({ parentId: null, kind: 'space' })
  }, [])

  const tree = useMemo(() => buildContainerTree(containers), [containers])
  // A location opened from elsewhere (search, a breadcrumb) is revealed and scrolled to, once.
  const revealed = useRef<string | null>(null)
  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!selected || revealed.current === selected) return
    const path = containerPath(containers, selected)
    if (!path.length) return
    revealed.current = selected
    const missing = path.slice(0, -1).filter((id) => !expanded.includes(id))
    if (missing.length) setExpanded([...expanded, ...missing])
    // After the expanded branches render; not cancelled by the re-run that expanding causes.
    setTimeout(
      () =>
        navRef.current
          ?.querySelector('.tree:not(.favs) .row.active')
          ?.scrollIntoView({ block: 'nearest' }),
      50,
    )
  }, [selected, containers, expanded, setExpanded])
  const live = useMemo(() => {
    const ok = liveContainerIds(containers)
    return containers.filter((c) => ok.has(c.id))
  }, [containers])

  const fixed = useMemo(() => fixedRanks(live), [live])

  const setOpen = (id: string, open: boolean) => {
    const has = expanded.includes(id)
    if (!open && has) setExpanded(expanded.filter((c) => c !== id))
    if (open && !has) setExpanded([...expanded, id])
  }
  /**
   * The name opens the location (its imported view, else a list of the tasks inside it) and
   * expands it; only the chevron folds it again.
   */
  const activate = (c: Container, kids: number) => {
    onSelect(c.id)
    if (kids > 0) setOpen(c.id, true)
  }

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
      const spaces = live.filter((x) => !x.parent_id).length
      const c = await actions.createSpace(n, PALETTE[spaces % PALETTE.length])
      setOpen(c.id, true)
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

  /** The colour a list shows without its own: its space's. */
  const spaceColor = (c: Container) => live.find((x) => x.id === spaceIdOf(c))?.color ?? null

  const menuItems = (c: Container): MenuItem[] => {
    const hasKids = live.some((x) => x.parent_id === c.id)
    const isSpace = c.parent_id === null
    const kind = containerKind(c, hasKids)
    const current = (c.color ?? (isSpace ? null : spaceColor(c)))?.toLowerCase() ?? null
    // An imported colour outside the swatches still shows, marked, so the current one is seen.
    const own: [string, string][] =
      current && !PALETTE.includes(current) ? [['Current colour', current]] : []
    // Swatches, then (for lists and folders) icons; CSS lays the submenu out as grids.
    const look: MenuItem[] = [
      ...[...own, ...SWATCHES].map(([name, hex]) => ({
        label: name,
        dot: hex,
        check: current === hex,
        onClick: () => void actions.recolor(c.id, hex),
      })),
      ...(isSpace
        ? []
        : ICONS.map(([key, name, draw]) => ({
            label: `${name} icon`,
            icon: draw({ size: 16 }),
            check: (c.icon ?? (kind === 'folder' ? 'folder' : 'list')) === key,
            onClick: () => void actions.setIcon(c.id, key),
          }))),
    ]
    return [
      ...(fixed.has(c.id) ? [] : [{ label: 'Rename', onClick: () => setRenaming(c.id) }]),
      { label: 'Colour & icon', children: look },
      { label: 'Statuses…', onClick: () => setStatusesOf(c.id) },
      ...(canCreate(kind, 'list')
        ? [{ label: 'New list', onClick: () => startAdd({ parentId: c.id, kind: 'list' }) }]
        : []),
      ...(canCreate(kind, 'folder')
        ? [{ label: 'New folder', onClick: () => startAdd({ parentId: c.id, kind: 'folder' }) }]
        : []),
      {
        label: c.favorite ? 'Remove from favourites' : 'Add to favourites',
        onClick: () => void actions.setFavorite(c.id, !c.favorite),
      },
      ...(fixed.has(c.id)
        ? []
        : [
            {
              label: 'Archive',
              sep: true,
              onClick: () => void actions.setArchived(c.id, true),
            },
            {
              label: hasKids ? 'Delete with contents' : 'Delete',
              danger: true,
              onClick: () => askDelete(c),
            },
          ]),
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

  /**
   * The name field of a new space, folder or list holds the focus even when the menu that
   * opened it hands focus back to its button as it closes, so typed keys never reach shortcuts.
   */
  const keepFocus = (el: HTMLInputElement | null) => {
    if (!el) return
    requestAnimationFrame(() => {
      if (el.isConnected && document.activeElement !== el) el.focus()
    })
  }

  const addRow = (parentId: string | null, depth: number) =>
    adding &&
    adding.parentId === parentId && (
      <li key="adding" className="row adding" style={{ paddingLeft: 8 + depth * 16 }}>
        <input
          autoFocus
          ref={keepFocus}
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

  /** A tree row; a favourite's copy neither expands nor drags (the tree below does). */
  const renderRow = (c: Container, kids: number, depth: number, fav = false) => {
    const kind = containerKind(c, kids > 0)
    const open = expanded.includes(c.id)
    const canOpen = kids > 0 && !fav
    const space = kind === 'space' ? c : live.find((x) => x.id === spaceIdOf(c))
    const cls =
      `row${selected === c.id ? ' active' : ''}${c.archived ? ' archived' : ''}` +
      `${canOpen ? ' expandable' : ''}` +
      `${drop?.id === c.id ? ` drop-${drop.place}` : ''}` +
      `${dragId === c.id ? ' dragging' : ''}`
    const icon =
      kind === 'space' ? (
        <SpaceAvatar space={c} />
      ) : (
        <LocationIcon
          c={c}
          kind={kind}
          color={kind === 'list' ? (c.color ?? space?.color) : c.color}
        />
      )
    return (
      <div
        className={cls}
        style={{ '--depth': depth } as CSSProperties}
        draggable={!fav && renaming !== c.id && !fixed.has(c.id)}
        onDragStart={(e) => {
          setDragId(c.id)
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', c.id)
        }}
        onDragEnd={() => {
          setDragId(null)
          setDrop(null)
        }}
        onDragOver={(e) => onDragOver(e, c.id)}
        onDrop={onDropRow}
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
              title={open ? `Collapse ${c.name}` : `Expand ${c.name}`}
              aria-expanded={open}
            >
              <Caret open={open} />
            </button>
          )}
        </span>
        {renaming === c.id && !fav ? (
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
          <button className="row-main" onClick={() => activate(c, kids)}>
            <span className="name">{c.name}</span>
            {fixed.has(c.id) && (
              <span className="row-fixed" title={FIXED_NOTE}>
                <Lock size={12} aria-hidden />
                <span className="sr-only">, {FIXED_NOTE}</span>
              </span>
            )}
          </button>
        )}
        <span className="row-actions">
          <button
            className="icon-btn"
            aria-label={`Actions for ${c.name}`}
            title={`Actions for ${c.name}`}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setMenu({ id: c.id, x: r.left, y: r.bottom + 2 })
            }}
          >
            <Ellipsis size={16} />
          </button>
          {kind !== 'list' && (
            <button
              className="icon-btn"
              aria-label={`Add inside ${c.name}`}
              title={`Add inside ${c.name}`}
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
  const favorites = useMemo(() => {
    const shown = new Set<string>()
    const walk = (ns: ContainerNode[]) =>
      ns.forEach((n) => {
        shown.add(n.container.id)
        walk(n.children)
      })
    walk(tree)
    return live.filter((c) => c.favorite && shown.has(c.id))
  }, [live, tree])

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

  return (
    <nav className="sidebar" aria-label="Folders" ref={navRef}>
      <header className="side-head">
        <h2>Folders</h2>
        <span className="side-tools">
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
        <button
          className="icon-btn side-add"
          aria-label="New space"
          title="New space"
          onClick={() => startAdd({ parentId: null, kind: 'space' })}
        >
          <Plus size={16} />
        </button>
      </header>
      <div className="side-scroll">
        {favorites.length > 0 && (
          <>
            <h3 className="side-sub">Favorites</h3>
            <ul className="tree favs">
              {favorites.map((c) => (
                <li key={`fav-${c.id}`}>
                  {renderRow(c, live.some((x) => x.parent_id === c.id) ? 1 : 0, 0, true)}
                </li>
              ))}
            </ul>
            <h3 className="side-sub">Spaces</h3>
          </>
        )}
        <ul className="tree">
          {tree.map((n) => renderNode(n, 0))}
          {addRow(null, 0)}
        </ul>
        {known && !hasSpaces(known) && !adding && (
          <div className="lv-empty">
            <p>No spaces yet</p>
            <Button variant="primary" onClick={() => startAdd({ parentId: null, kind: 'space' })}>
              New space
            </Button>
          </div>
        )}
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
      {statusesOf && <StatusEditor containerId={statusesOf} onClose={() => setStatusesOf(null)} />}
      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          message={`This also deletes ${describeContents(deleting)}. You can undo it right after${
            isTouch() ? '' : ' with Ctrl+Z'
          }.`}
          confirmLabel="Delete"
          danger
          onConfirm={() => {
            void actions.deleteContainer(deleting.id)
            setDeleting(null)
          }}
          onCancel={() => setDeleting(null)}
        />
      )}
    </nav>
  )
}
