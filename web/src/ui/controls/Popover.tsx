import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useIsMobile } from '../../app'
import { isTouch } from '../../lib/touch'
import { useDismissOnScroll, useFocusReturn, useLayer } from './layers'
import { placeBeside, placePopover, pointRect, type Rect } from './placement'
import { NestBody, useNested } from './nest'
import { Sheet } from './Sheet'

/** Where a floating layer opens: under an element, or at a point (a context menu). */
export type Anchor = RefObject<HTMLElement | null> | { x: number; y: number }

export const anchorRect = (a: Anchor | undefined, fallback: Element | null): Rect | null => {
  if (a && 'x' in a) return pointRect(a.x, a.y)
  const el = a ? a.current : fallback
  return el ? el.getBoundingClientRect() : null
}

export interface PopoverProps {
  label: string
  onClose: () => void
  children: ReactNode
  /** The trigger. Without one the popover renders in place and opens under its parent element. */
  anchor?: Anchor
  className?: string
  /** On phones: a bottom sheet (default) or the floating box. */
  phone?: 'sheet' | 'popover'
  /** Sheet title on phones; the label by default. */
  title?: string
  /** Focus the first text field when opened (desktop); off for fields that keep focus. */
  autoFocus?: boolean
  role?: 'dialog' | 'listbox' | 'menu'
  /** Phones: the sheet shows a back arrow to this (a picker opened from a menu). */
  onBack?: () => void
  /** `beside`: right of the trigger (below when there is no room), keeping the rows under it. */
  placement?: 'below' | 'beside'
}

/**
 * Floating layer under its trigger (design-system 12): flips above when the room below is
 * short, never covers the trigger, stays 8px inside the viewport. Escape and outside presses
 * close only this layer; focus returns to the trigger. On phones it is a bottom sheet.
 */
export function Popover(props: PopoverProps) {
  const phone = useIsMobile()
  if (phone && (props.phone ?? 'sheet') === 'sheet') {
    return (
      <Sheet
        label={props.label}
        title={props.title ?? props.label}
        onClose={props.onClose}
        onBack={props.onBack}
      >
        {props.children}
      </Sheet>
    )
  }
  return <Floating {...props} />
}

function Floating({
  label,
  onClose,
  children,
  anchor,
  className = '',
  autoFocus = true,
  role = 'dialog',
  placement = 'below',
}: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null)
  const parent = useRef<Element | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null)

  const place = () => {
    const el = ref.current
    if (!el) return
    parent.current ??= el.parentElement
    const a = anchorRect(anchor, parent.current)
    if (!a) return
    const vp = { width: window.innerWidth, height: window.innerHeight }
    const gap = anchor && 'x' in anchor ? 0 : 4
    // Measure the natural size: the cap from the last placement must not feed back.
    const box = { width: el.offsetWidth, height: el.scrollHeight }
    const p =
      placement === 'beside' && !('x' in (anchor ?? {}))
        ? placeBeside(a, box, vp)
        : placePopover(a, box, vp, gap)
    setPos((old) =>
      old && old.left === p.left && old.top === p.top && old.maxHeight === p.maxHeight
        ? old
        : { left: p.left, top: p.top, maxHeight: p.maxHeight },
    )
  }
  useLayoutEffect(place)
  // A popover that grows after opening (a section unfolds) is placed again.
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => place())
    ro.observe(el)
    return () => ro.disconnect()
  })

  const [nested, setNested] = useNested()
  useLayer({
    ref,
    anchor: () => (anchor && !('x' in anchor) ? anchor.current : parent.current),
    // Escape leaves a nested picker first.
    onEscape: () => (nested ? nested.onBack() : onClose()),
    onOutside: onClose,
  })
  useDismissOnScroll(ref, onClose, () =>
    anchor && !('x' in anchor) ? anchor.current : parent.current,
  )
  useFocusReturn(ref)

  // Hidden until placed, so autoFocus cannot act at mount: focus the field now. Not on touch:
  // the soft keyboard would cover the list being picked from.
  const placed = pos !== null
  useEffect(() => {
    if (!placed || !autoFocus || isTouch()) return
    ref.current
      ?.querySelector<HTMLElement>('input[autofocus], input:not([type]), input[type="search"]')
      ?.focus()
  }, [placed, autoFocus])

  const box = (
    <div
      ref={ref}
      className={`pop ui-popover ${className}`.trim()}
      role={role}
      aria-label={label}
      data-layer=""
      style={{
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        maxHeight: pos?.maxHeight,
        visibility: pos ? 'visible' : 'hidden',
      }}
    >
      <NestBody nested={nested} setNested={setNested}>
        {children}
      </NestBody>
    </div>
  )
  // Without an anchor it renders in place (its parent is the trigger); else above everything.
  return anchor ? createPortal(box, document.body) : box
}
