/**
 * Picks a group of what a page shows. From 900 px a list at the left with the parts indented;
 * below that a row of chips that scrolls sideways, and the picked group's parts in a second row.
 */
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import './GroupNav.css'

export interface NavItem {
  id: string
  name: string
  count: number
  icon?: ReactNode
}

export interface NavGroup extends NavItem {
  children?: NavItem[]
}

export function GroupNav({
  label,
  groups,
  value,
  onPick,
  chips,
}: {
  label: string
  groups: NavGroup[]
  value: string
  onPick: (id: string) => void
  /** Always the rows of chips: for a pane or a pop-up too narrow for a list. */
  chips?: boolean
}) {
  const nav = useRef<HTMLElement>(null)
  // the picked chip into sight, without moving the page
  useLayoutEffect(() => {
    for (const el of nav.current?.querySelectorAll<HTMLElement>('[aria-current]') ?? []) {
      const row = el.closest<HTMLElement>('.gn-row')
      if (!row || row.scrollWidth <= row.clientWidth) continue
      const [chip, box] = [el.getBoundingClientRect(), row.getBoundingClientRect()]
      if (chip.left < box.left || chip.right > box.right) {
        row.scrollLeft += chip.left - box.left - (box.width - chip.width) / 2
      }
    }
  }, [value])

  const button = (item: NavItem, open?: boolean) => (
    <button
      key={item.id}
      type="button"
      className={open ? 'gn-item gn-parent' : 'gn-item'}
      aria-current={item.id === value ? 'true' : undefined}
      onClick={() => onPick(item.id)}
    >
      {item.icon}
      <span className="gn-name">{item.name}</span>
      <span className="gn-count">{item.count}</span>
    </button>
  )
  const open = groups.find((g) => g.id === value || g.children?.some((c) => c.id === value))
  return (
    <nav ref={nav} className={chips ? 'gn gn-flat' : 'gn'} aria-label={label}>
      <div className="gn-row gn-groups">
        {groups.map((group) => {
          const inside = group === open && !!group.children?.length
          return (
            <div key={group.id} className={inside ? 'gn-group gn-open' : 'gn-group'}>
              {button(group, inside && group.id !== value)}
              {group.children && (
                <div className="gn-children">{group.children.map((c) => button(c))}</div>
              )}
            </div>
          )
        })}
      </div>
      {!!open?.children?.length && (
        <div className="gn-row gn-second">
          {button({ ...open, name: 'All', icon: undefined })}
          {open.children.map((c) => button(c))}
        </div>
      )}
    </nav>
  )
}
