import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useIsMobile } from '../../app'
import { isTouch } from '../../lib/touch'
import { ChevronRight } from '../icons'
import { menuIntent } from './keys'
import { useDismissOnScroll, useFocusReturn, useLayer } from './layers'
import { placeAtPoint, placePopover, placeSubmenu } from './placement'
import { anchorRect, type Anchor } from './Popover'
import { Sheet } from './Sheet'

export interface MenuItem {
  label: string
  onClick?: () => void
  danger?: boolean
  disabled?: boolean
  /** Keyboard hint, desktop only. */
  hint?: string
  /** Opens a submenu instead of acting. */
  children?: MenuItem[]
  /** Draws a divider above this entry. */
  sep?: boolean
  /** Colour dot shown before the label. */
  dot?: string
  /** Leading 16px icon. */
  icon?: ReactNode
  /**
   * Single choice: true marks the current entry, shown with the accent tint and no tick
   * (design-r8 A); set it (true or false) on every entry of the choice.
   */
  check?: boolean
}

export interface MenuProps {
  items: MenuItem[]
  /** The trigger element, or the pointer position of a context menu. */
  anchor: Anchor
  onClose: () => void
  /** Accessible name; also the sheet title on phones. */
  label: string
  /** Content above the entries, e.g. quick action chips. */
  header?: ReactNode
  className?: string
}

/** Delay before hovering opens or leaves a submenu (design-system 12). */
const HOVER_MS = 120

/**
 * Menu with submenus (design-system 12). Desktop: a floating list whose submenus open beside
 * it, never over it, on hover after 120ms or with Enter or →; ← and Escape go back. Phones: a
 * bottom sheet where a submenu replaces the list, with a back arrow (Android Back goes back).
 */
export function Menu(props: MenuProps) {
  const phone = useIsMobile()
  return phone ? <SheetMenu {...props} /> : <FloatingMenu {...props} />
}

function act(item: MenuItem, onClose: () => void) {
  onClose()
  item.onClick?.()
}

function FloatingMenu({ items, anchor, onClose, label, header, className }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const a = anchorRect(anchor, null)
    if (!el || !a) return
    const vp = { width: window.innerWidth, height: window.innerHeight }
    const box = { width: el.offsetWidth, height: el.scrollHeight }
    // At the pointer for a stripe, block or right-click; 4px below a button (design-r8 A).
    const p = 'x' in anchor ? placeAtPoint(anchor.x, anchor.y, box, vp) : placePopover(a, box, vp)
    setPos({ left: p.left, top: p.top, maxHeight: p.maxHeight })
  }, [anchor])
  useLayer({
    ref,
    anchor: () => ('x' in anchor ? null : anchor.current),
    onEscape: onClose,
    onOutside: onClose,
  })
  // Another part of the page scrolling (a calendar going to now) leaves a button where it was.
  useDismissOnScroll(ref, onClose, () => ('x' in anchor ? null : anchor.current))
  useFocusReturn(ref)
  return createPortal(
    <MenuPanel
      panelRef={ref}
      items={items}
      label={label}
      onClose={onClose}
      header={header}
      className={className}
      style={{
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        maxHeight: pos?.maxHeight,
        visibility: pos ? 'visible' : 'hidden',
      }}
    />,
    document.body,
  )
}

interface PanelProps {
  panelRef: React.RefObject<HTMLDivElement | null>
  items: MenuItem[]
  label: string
  onClose: () => void
  /** Set on a submenu: leaves it and returns focus to its parent entry. */
  onBack?: () => void
  header?: ReactNode
  className?: string
  style: React.CSSProperties
}

function MenuPanel({
  panelRef,
  items,
  label,
  onClose,
  onBack,
  header,
  className,
  style,
}: PanelProps) {
  const [active, setActive] = useState(-1)
  const [open, setOpen] = useState<number | null>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  // The panel takes focus so the keys work at once; an entry takes it when one is active.
  useEffect(() => {
    if (style.visibility === 'hidden') return
    if (onBack) itemRefs.current[active >= 0 ? active : 0]?.focus()
    else panelRef.current?.focus({ preventScroll: true })
  }, [style.visibility]) // eslint-disable-line react-hooks/exhaustive-deps
  const focusItem = (i: number) => {
    setActive(i)
    itemRefs.current[i]?.focus()
  }
  const hover = (i: number) => {
    setActive(i)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpen(items[i]?.children ? i : null), HOVER_MS)
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== panelRef.current && !panelRef.current?.contains(e.target as Node)) return
    const intent = menuIntent(e.key, {
      index: active,
      count: items.length,
      disabled: (i) => !!items[i]?.disabled,
      hasSub: (i) => !!items[i]?.children?.length,
      nested: !!onBack,
    })
    if (!intent) return
    e.preventDefault()
    e.stopPropagation()
    if (intent.type === 'move') focusItem(intent.index)
    else if (intent.type === 'open') setOpen(active)
    else if (intent.type === 'activate') act(items[active]!, onClose)
    else if (intent.type === 'back') onBack?.()
    else onClose()
  }
  return (
    <>
      <div
        ref={panelRef}
        className={['cm', 'ui-menu', className].filter(Boolean).join(' ')}
        role="menu"
        aria-label={label}
        data-layer=""
        tabIndex={-1}
        style={style}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
        onMouseLeave={() => clearTimeout(timer.current)}
      >
        {header}
        {items.map((m, i) => (
          <div key={m.label + i} className={`cm-item-wrap${m.sep ? ' sep' : ''}`}>
            <button
              ref={(el) => {
                itemRefs.current[i] = el
              }}
              type="button"
              role={m.check === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={m.check}
              tabIndex={i === active ? 0 : -1}
              disabled={m.disabled}
              aria-haspopup={m.children ? 'menu' : undefined}
              aria-expanded={m.children ? open === i : undefined}
              className={`cm-item${m.danger ? ' danger' : ''}${i === active ? ' on' : ''}${
                m.check ? ' cur' : ''
              }`}
              onMouseEnter={() => hover(i)}
              onClick={() => {
                if (m.children) {
                  clearTimeout(timer.current)
                  setOpen(i)
                } else act(m, onClose)
              }}
            >
              <MenuRow item={m} />
            </button>
          </div>
        ))}
      </div>
      {open !== null && items[open]?.children && (
        <Submenu
          parent={panelRef}
          item={itemRefs.current[open] ?? null}
          items={items[open]!.children!}
          label={items[open]!.label}
          onClose={onClose}
          onBack={() => {
            setOpen(null)
            focusItem(open)
          }}
        />
      )}
    </>
  )
}

function Submenu({
  parent,
  item,
  items,
  label,
  onClose,
  onBack,
}: {
  parent: React.RefObject<HTMLDivElement | null>
  item: HTMLElement | null
  items: MenuItem[]
  label: string
  onClose: () => void
  onBack: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const p = parent.current
    if (!el || !p || !item) return
    const vp = { width: window.innerWidth, height: window.innerHeight }
    const box = { width: el.offsetWidth, height: el.offsetHeight }
    setPos(placeSubmenu(p.getBoundingClientRect(), item.getBoundingClientRect(), box, vp))
  }, [item, parent])
  useLayer({ ref, onEscape: onBack })
  return createPortal(
    <MenuPanel
      panelRef={ref}
      items={items}
      label={label}
      onClose={onClose}
      onBack={onBack}
      className="cm-fly"
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
    />,
    document.body,
  )
}

function MenuRow({ item: m }: { item: MenuItem }) {
  return (
    <>
      {m.icon && <span className="cm-icon">{m.icon}</span>}
      {m.dot && <span className="cm-dot" style={{ background: m.dot }} />}
      <span className="cm-label">{m.label}</span>
      {m.hint && !isTouch() && <span className="cm-hint">{m.hint}</span>}
      {m.children && <ChevronRight size={14} className="cm-hint" />}
    </>
  )
}

function SheetMenu({ items, onClose, label, header }: MenuProps) {
  const [path, setPath] = useState<MenuItem[]>([])
  const page = path[path.length - 1]
  const shown = page?.children ?? items
  return (
    <Sheet
      label={label}
      title={page?.label ?? label}
      onClose={onClose}
      onBack={path.length ? () => setPath(path.slice(0, -1)) : undefined}
    >
      {!page && header}
      <div className="ui-sheet-list" role="menu" aria-label={page?.label ?? label}>
        {shown.map((m, i) => (
          <div key={m.label + i} className={`cm-item-wrap${m.sep ? ' sep' : ''}`}>
            <button
              type="button"
              role={m.check === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={m.check}
              disabled={m.disabled}
              className={`cm-item${m.danger ? ' danger' : ''}${m.check ? ' cur' : ''}`}
              onClick={() => (m.children ? setPath([...path, m]) : act(m, onClose))}
            >
              <MenuRow item={m} />
            </button>
          </div>
        ))}
      </div>
    </Sheet>
  )
}
