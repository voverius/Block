import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

interface Drag {
  id: string
  from: number
  to: number
  /** How far the dragged card has moved, within the list. */
  dy: number
  startY: number
  boxes: { top: number; height: number }[]
}

/**
 * Reorders a list by its handles: drag with a finger or mouse, or the arrow keys. The dragged card
 * follows the pointer and the others make room; `onMove` gets the new index once it is let go.
 */
export function useReorder(ids: string[], onMove: (id: string, to: number) => void) {
  const list = useRef<HTMLUListElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)

  const start = (id: string) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !list.current) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const boxes = [...list.current.children].map((el) => el.getBoundingClientRect())
    const from = ids.indexOf(id)
    setDrag({ id, from, to: from, dy: 0, startY: e.clientY, boxes })
  }
  const follow = (e: PointerEvent) => {
    if (!drag) return
    const { boxes, from } = drag
    const [me, last] = [boxes[from]!, boxes.at(-1)!]
    const low = boxes[0]!.top - me.top
    const high = last.top + last.height - me.top - me.height
    const dy = Math.min(high, Math.max(low, e.clientY - drag.startY))
    // A card is passed once the dragged one covers half of it.
    const [top, bottom] = [me.top + dy, me.top + me.height + dy]
    const middle = (b: Drag['boxes'][number]) => b.top + b.height / 2
    const above = boxes.slice(0, from).filter((b) => top < middle(b)).length
    const below = boxes.slice(from + 1).filter((b) => bottom > middle(b)).length
    const to = from - above + below
    setDrag({ ...drag, dy, to })
  }
  const end = () => {
    if (drag && drag.to !== drag.from) onMove(drag.id, drag.to)
    setDrag(null)
  }
  const keys = (id: string) => (e: KeyboardEvent) => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key]
    if (!step) return
    e.preventDefault()
    const to = ids.indexOf(id) + step
    if (to >= 0 && to < ids.length) onMove(id, to)
  }

  const shift = (i: number): number => {
    if (!drag) return 0
    const { from, to, dy, boxes } = drag
    if (i === from) return dy
    const room = boxes[from]!.height + 8
    if (i > from && i <= to) return -room
    return i < from && i >= to ? room : 0
  }
  return {
    list,
    /** Props of the row at an index. */
    row: (i: number) => ({
      className: drag?.from === i ? 'lb-dragged' : undefined,
      style: drag ? { transform: `translateY(${shift(i)}px)` } : undefined,
    }),
    /** Props of the handle of a row. */
    handle: (id: string) => ({
      onPointerDown: start(id),
      onPointerMove: follow,
      onPointerUp: end,
      onPointerCancel: () => setDrag(null),
      onKeyDown: keys(id),
    }),
  }
}
