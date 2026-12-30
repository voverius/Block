import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * The page frame's slots (design-r8 B). The view title sits in the app header; under it one
 * 48px toolbar (52px on phones) has time navigation and filters on the left and view mode,
 * display options and actions on the right; an optional second row holds a list's filters;
 * a time grid puts its `ZoomBar` over its own right-hand corner. A row without content is not shown.
 */
export interface PageSlots {
  time: HTMLElement | null
  filters: HTMLElement | null
  actions: HTMLElement | null
  sub: HTMLElement | null
  setTitle: (title: string | null) => void
}

export const PageSlotsContext = createContext<PageSlots>({
  time: null,
  filters: null,
  actions: null,
  sub: null,
  setTitle: () => {},
})

export interface PageHeaderProps {
  /** Replaces the view's title in the app header while mounted. */
  title?: string
  /** Toolbar left, first: the shared `TimeNav`. */
  time?: ReactNode
  /** Toolbar left, after the time: chips, view tabs, report filters. */
  filters?: ReactNode
  /** Toolbar right: view mode, display options, secondary actions, then one primary action. */
  actions?: ReactNode
  /** A second 48px toolbar row, e.g. a list's Group, Filter and Sort. */
  sub?: ReactNode
}

const put = (node: ReactNode, el: HTMLElement | null) =>
  node && el ? createPortal(node, el) : null

/**
 * A view's part of the page frame. Several may be mounted at once (Folders: the location adds
 * its view tabs, the list its actions); each slot shows them in mount order.
 */
export function PageHeader({ title, time, filters, actions, sub }: PageHeaderProps) {
  const slots = useContext(PageSlotsContext)
  const { setTitle } = slots
  useEffect(() => {
    if (title === undefined) return
    setTitle(title)
    return () => setTitle(null)
  }, [title, setTitle])
  return (
    <>
      {put(time, slots.time)}
      {put(filters, slots.filters)}
      {put(actions, slots.actions)}
      {put(sub, slots.sub)}
    </>
  )
}
