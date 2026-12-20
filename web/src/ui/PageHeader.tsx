import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * The page header belongs to the app frame (title left; timer control and search right). A page
 * adds its own controls between the two with `<PageHeader>`: they render into the frame's slot,
 * so every page keeps one 48px header row and the timer sits at the same place on each.
 */
export interface HeaderSlot {
  el: HTMLElement | null
  setTitle: (title: string | null) => void
}

export const HeaderSlotContext = createContext<HeaderSlot>({ el: null, setTitle: () => {} })

/** Page controls in the frame header; `title` replaces the page title while mounted. */
export function PageHeader({ title, children }: { title?: string; children?: ReactNode }) {
  const { el, setTitle } = useContext(HeaderSlotContext)
  useEffect(() => {
    if (title === undefined) return
    setTitle(title)
    return () => setTitle(null)
  }, [title, setTitle])
  return el && children ? createPortal(children, el) : null
}
