import { useEffect, useRef, useState } from 'react'
import { useIsMobile } from '../app'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { Ellipsis, ListChecks, Plus } from './icons'

export interface TabView {
  id: string
  name: string
  type: string
}

interface Props {
  views: TabView[]
  current: string
  onPick: (id: string) => void
  onAdd: () => void
  onRename: (id: string, name: string) => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
}

/** The By year tab is the app's own: it has no rename, copy or delete. */
const fixed = (id: string) => id.startsWith('default.year.')

type Menu = { x: number; y: number; id: string }

/**
 * The view tabs of a location in ClickUp order, with "+ View" to add a list view, and a menu
 * per tab (rename, duplicate, delete). The row scrolls sideways on phones.
 */
export function ViewTabs({
  views,
  current,
  onPick,
  onAdd,
  onRename,
  onDuplicate,
  onDelete,
}: Props) {
  const row = useRef<HTMLDivElement>(null)
  // Phones: tapping the open tab opens its menu, so no separate "..." sits in the strip.
  const phone = useIsMobile()
  const [menu, setMenu] = useState<Menu | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  // The active tab scrolls into view, so a phone never hides which view is open.
  useEffect(() => {
    const tab = row.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    const el = row.current
    if (!tab || !el) return
    const left = tab.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft
    if (left < el.scrollLeft || left + tab.offsetWidth > el.scrollLeft + el.clientWidth) {
      el.scrollTo({ left: Math.max(0, left - 16) })
    }
  }, [current, views.length])

  const tabMenu = (v: TabView): MenuItem[] => [
    { label: 'Rename', onClick: () => setRenaming(v.id) },
    { label: 'Duplicate', onClick: () => onDuplicate(v.id) },
    {
      label: 'Delete view',
      sep: true,
      danger: true,
      disabled: views.length < 2,
      onClick: () => onDelete(v.id),
    },
  ]
  const open = (e: { currentTarget: Element }, id: string) => {
    const r = e.currentTarget.getBoundingClientRect()
    setMenu({ x: r.left, y: r.bottom + 2, id })
  }

  return (
    <div className="view-tabs" role="tablist" aria-label="Views" ref={row}>
      {views.map((v) => {
        const on = v.id === current
        const icon = <ListChecks size={15} />
        if (renaming === v.id) {
          return (
            <span key={v.id} className="vt-rename">
              {icon}
              <input
                autoFocus
                aria-label={`Rename view ${v.name}`}
                defaultValue={v.name}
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
                  onRename(v.id, e.currentTarget.value)
                }}
              />
            </span>
          )
        }
        return (
          <span key={v.id} className={`vt-tab${on ? ' on' : ''}`}>
            <button
              role="tab"
              aria-selected={on}
              className={on ? 'on' : ''}
              onClick={(e) => (phone && on && !fixed(v.id) ? open(e, v.id) : onPick(v.id))}
              onDoubleClick={() => !fixed(v.id) && setRenaming(v.id)}
              onContextMenu={(e) => {
                e.preventDefault()
                if (!fixed(v.id)) setMenu({ x: e.clientX, y: e.clientY, id: v.id })
              }}
            >
              {icon}
              <span>{v.name}</span>
            </button>
            {on && !phone && !fixed(v.id) && (
              <button
                className="vt-more"
                aria-label={`Options for view ${v.name}`}
                title={`Options for view ${v.name}`}
                onClick={(e) => open(e, v.id)}
              >
                <Ellipsis size={14} />
              </button>
            )}
          </span>
        )
      })}
      <button className="vt-add" aria-label="Add view" onClick={onAdd}>
        <Plus size={14} /> <span>View</span>
      </button>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={tabMenu(views.find((v) => v.id === menu.id) ?? views[0]!)}
        />
      )}
    </div>
  )
}
