/** How much room the sports and food screens have; the window's size alone does not say. */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { backStack } from './controls/backStack'
import { pushLayer } from './controls/layers'

export type Columns = 1 | 2 | 3

/** The thresholds styles.css uses in its `@container sp` rules. */
export const columnsFor = (width: number): Columns => (width >= 1800 ? 3 : width >= 640 ? 2 : 1)

const content = () => document.querySelector<HTMLElement>('.view-sports > .view')

/** Calls `read` with the element's width now and whenever it changes; hidden counts as no news. */
function watch(
  el: HTMLElement,
  read: (size: number) => void,
  side: 'clientWidth' | 'clientHeight' = 'clientWidth',
) {
  const now = () => {
    if (el[side]) read(el[side])
  }
  now()
  if (typeof ResizeObserver === 'undefined') return undefined
  const observer = new ResizeObserver(now)
  observer.observe(el)
  return () => observer.disconnect()
}

export function useColumns(): Columns {
  const [columns, setColumns] = useState(() => columnsFor(content()?.clientWidth ?? 0))
  useLayoutEffect(() => {
    const el = content()
    if (el) return watch(el, (width) => setColumns(columnsFor(width)))
  }, [])
  return columns
}

/** An element's width in pixels, so a chart can draw at 1:1 and keep its text one size. */
export function useWidth(ref: RefObject<HTMLElement | null>, fallback: number): number {
  const [width, setWidth] = useState(fallback)
  useLayoutEffect(() => {
    if (ref.current) return watch(ref.current, setWidth)
  }, [ref])
  return width
}

/** The same for the height, of a box whose height does not come from what is in it. */
export function useHeight(ref: RefObject<HTMLElement | null>, fallback: number): number {
  const [height, setHeight] = useState(fallback)
  useLayoutEffect(() => {
    if (ref.current) return watch(ref.current, setHeight, 'clientHeight')
  }, [ref])
  return height
}

/**
 * A step within a page that Back and Escape undo. Unlike `useLayer` it floats over nothing, so
 * presses elsewhere on the page go through.
 */
export function useStepBack(active: boolean, onBack: () => void) {
  const latest = useRef(onBack)
  latest.current = onBack
  useEffect(() => {
    if (!active) return
    const off = pushLayer({ el: () => null, onEscape: () => latest.current() })
    // Deferred, so React's development double mount does not leave a stray history entry.
    let release: (() => void) | undefined
    const t = setTimeout(() => (release = backStack.push(() => latest.current())))
    return () => {
      off()
      clearTimeout(t)
      release?.()
    }
  }, [active])
}
