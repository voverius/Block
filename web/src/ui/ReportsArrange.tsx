import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { saveSettings, useSettings } from '../data/settings'
import {
  clampH,
  clampSplit,
  movePeriod,
  resized,
  widened,
  type Placed,
  type ReportLayout,
  type Side,
} from '../lib/reportLayout'

/** The dashboard is a grid of twelfths from here on; under it one period per line. */
const WIDE = '(min-width: 1800px)'
export const isWide = () => window.matchMedia(WIDE).matches

/** The stored layout, ahead of it while a drag is under way or its save is on its way. */
export function useReportLayout() {
  const stored = useSettings().reportLayout
  const [draft, setDraft] = useState<ReportLayout | null>(null)
  const was = useRef(stored)
  useEffect(() => {
    if (was.current === stored) return
    was.current = stored
    setDraft(null)
  }, [stored])
  return {
    layout: draft ?? stored,
    /** Shows a layout without saving it; null goes back to the saved one. */
    preview: setDraft,
    save: (l: ReportLayout) => {
      setDraft(l)
      const undo = () => setDraft(null)
      saveSettings({ reportLayout: l }).then((saved) => saved ?? undo(), undo)
    },
  }
}
export type LayoutState = ReturnType<typeof useReportLayout>

/** Follows the pointer from a press until release; Escape or a lost pointer cancels. */
function track(on: { move: (e: PointerEvent) => void; end: (done: boolean) => void }) {
  const stop = (done: boolean) => {
    window.removeEventListener('pointermove', on.move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('keydown', key, true)
    on.end(done)
  }
  const up = () => stop(true)
  const cancel = () => stop(false)
  const key = (e: globalThis.KeyboardEvent) => {
    if (e.key !== 'Escape') return
    e.stopPropagation()
    stop(false)
  }
  window.addEventListener('pointermove', on.move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('keydown', key, true)
}

const periodEls = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLElement>('.rp-sec[data-period]'),
]

type Drop =
  { kind: 'period'; target: string; side: Side; box: DOMRect } | { kind: 'swap'; box: DOMRect }

/**
 * Moving with the mouse: a period by its title, a card by its header. Over the card beside it the
 * two cards trade places; over another period the whole period goes to the side the bar shows.
 */
export function useArrange(
  root: RefObject<HTMLDivElement | null>,
  state: LayoutState,
  placed: Placed[],
) {
  const [drag, setDrag] = useState<{
    key: string
    label: string
    x: number
    y: number
    drop: Drop | null
  } | null>(null)
  const live = useRef({ state, placed })
  live.current = { state, placed }

  const findDrop = (key: string, card: HTMLElement | null, x: number, y: number): Drop | null => {
    const els = root.current ? periodEls(root.current) : []
    const away = (r: DOMRect) =>
      Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom))
    const near = els
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .sort((a, b) => away(a.box) - away(b.box))[0]
    if (!near) return null
    const { el, box } = near
    if (el.dataset.period === key) {
      const other = [...el.querySelectorAll<HTMLElement>('.rp-card')].find((c) => c !== card)
      const r = card && other?.getBoundingClientRect()
      return r && away(r) === 0 ? { kind: 'swap', box: r } : null
    }
    const dx = (x - box.left) / box.width - 0.5
    const dy = (y - box.top) / box.height - 0.5
    const side: Side =
      isWide() && Math.abs(dx) >= Math.abs(dy)
        ? dx < 0
          ? 'left'
          : 'right'
        : dy < 0
          ? 'top'
          : 'bottom'
    return { kind: 'period', target: el.dataset.period!, side, box }
  }

  const start = (e: ReactPointerEvent<HTMLElement>, key: string, label: string) => {
    if (e.button !== 0 || e.pointerType === 'touch') return
    if ((e.target as HTMLElement).closest('button')) return
    const card = e.currentTarget.closest<HTMLElement>('.rp-card')
    const scroller = root.current?.closest<HTMLElement>('.view') ?? null
    const from = { x: e.clientX, y: e.clientY }
    let at = from
    let moving = false
    let frame = 0
    const show = () =>
      setDrag({ key, label, x: at.x, y: at.y, drop: findDrop(key, card, at.x, at.y) })
    // Near the top or bottom of the page it scrolls, so far periods can be reached.
    const scroll = () => {
      const r = scroller?.getBoundingClientRect()
      const by = !r ? 0 : at.y < r.top + 60 ? -14 : at.y > r.bottom - 60 ? 14 : 0
      if (by) {
        scroller!.scrollTop += by
        show()
      }
      frame = requestAnimationFrame(scroll)
    }
    track({
      move: (p) => {
        at = { x: p.clientX, y: p.clientY }
        if (!moving && Math.hypot(at.x - from.x, at.y - from.y) < 5) return
        if (!moving) frame = requestAnimationFrame(scroll)
        moving = true
        show()
      },
      end: (done) => {
        cancelAnimationFrame(frame)
        setDrag(null)
        const drop = done && moving ? findDrop(key, card, at.x, at.y) : null
        if (!drop) return
        const { state: s, placed: all } = live.current
        if (drop.kind === 'swap') {
          const p = all.find((v) => v.key === key)!
          s.save(resized(s.layout, key, { flip: !p.flip, split: clampSplit(1 - p.split) }))
        } else s.save(movePeriod(s.layout, all, key, drop.target, drop.side))
      },
    })
  }

  let overlay: ReactNode = null
  if (drag) {
    const d = drag.drop
    const b = d?.box
    const across = d?.kind === 'period' && (d.side === 'top' || d.side === 'bottom')
    overlay = (
      <>
        {b && d.kind === 'swap' && (
          <div
            className="rp-drop box"
            style={{ left: b.left, top: b.top, width: b.width, height: b.height }}
          />
        )}
        {b && d.kind === 'period' && (
          <div
            className="rp-drop bar"
            style={{
              left: d.side === 'right' ? b.right + 10 : across ? b.left : b.left - 14,
              top: d.side === 'bottom' ? b.bottom + 10 : across ? b.top - 14 : b.top,
              width: across ? b.width : 4,
              height: across ? 4 : b.height,
            }}
          />
        )}
        <div className="rp-float" style={{ left: drag.x + 14, top: drag.y + 14 }}>
          {drag.label}
        </div>
      </>
    )
  }
  return { start, moving: drag?.key ?? null, overlay }
}

type Edge = 'height' | 'width' | 'split' | 'corner'
const EDGES: { edge: Edge; label: string }[] = [
  { edge: 'height', label: 'Height' },
  { edge: 'split', label: 'Width of the two cards' },
  { edge: 'width', label: 'Width' },
  { edge: 'corner', label: 'Size' },
]

/** The drag edges of a period's cards. A double click puts that size back to its default. */
export function ResizeEdges({
  period,
  title,
  placed,
  state,
}: {
  period: Placed
  title: string
  placed: Placed[]
  state: LayoutState
}) {
  const [on, setOn] = useState<Edge | null>(null)
  const { key } = period

  /** The periods on this one's line, which keep one height. */
  const measure = (el: HTMLElement) => {
    const sec = el.closest<HTMLElement>('.rp-sec')!
    const list = sec.parentElement!
    const line = periodEls(list).filter((s) => Math.abs(s.offsetTop - sec.offsetTop) < 2)
    const cols = sec.querySelector<HTMLElement>('.rp-cols')!
    return {
      line: line.map((s) => s.dataset.period!),
      height: sec.querySelector<HTMLElement>('.rp-card')!.offsetHeight,
      cols: cols.clientWidth - 16,
      // A twelfth of the page with its gap.
      unit: (list.clientWidth + 24) / 12,
    }
  }
  const apply = (
    from: ReportLayout,
    m: ReturnType<typeof measure>,
    edge: Edge,
    dx: number,
    dy: number,
  ): ReportLayout => {
    if (edge === 'split')
      return resized(from, key, { split: clampSplit(period.split + dx / m.cols) })
    let out = from
    if (edge !== 'height' && isWide()) {
      out = widened(out, placed, key, period.w + dx / m.unit)
    }
    if (edge !== 'width' && dy !== 0) {
      for (const k of m.line) out = resized(out, k, { h: clampH(m.height + dy) })
    }
    return out
  }

  const press = (e: ReactPointerEvent<HTMLElement>, edge: Edge) => {
    if (e.button !== 0) return
    e.preventDefault()
    const from = state.layout
    const m = measure(e.currentTarget)
    const at = { x: e.clientX, y: e.clientY }
    let next: ReportLayout | null = null
    setOn(edge)
    track({
      move: (p) => {
        next = apply(from, m, edge, p.clientX - at.x, p.clientY - at.y)
        state.preview(next)
      },
      end: (done) => {
        setOn(null)
        if (!next) return
        if (done) state.save(next)
        else state.preview(null)
      },
    })
  }
  const nudge = (e: KeyboardEvent<HTMLElement>, edge: Edge) => {
    const x = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    const y = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (edge === 'height' ? !y : !x) return
    e.preventDefault()
    const m = measure(e.currentTarget)
    const dx = x * (edge === 'split' ? m.cols * 0.05 : m.unit)
    state.save(apply(state.layout, m, edge, dx, y * 32))
  }
  const restore = (el: HTMLElement, edge: Edge) => {
    let out = state.layout
    if (edge === 'height' || edge === 'corner')
      for (const k of measure(el).line) out = resized(out, k, { h: undefined })
    if (edge === 'width' || edge === 'corner') out = resized(out, key, { w: undefined })
    if (edge === 'split') out = resized(out, key, { split: undefined })
    state.save(out)
  }

  return EDGES.map(({ edge, label }) => (
    <div
      key={edge}
      className={`rp-rs ${edge}${on === edge ? ' on' : ''}`}
      role="separator"
      aria-label={`${label}, ${title}`}
      aria-orientation={edge === 'height' ? 'horizontal' : 'vertical'}
      // The corner does with the mouse what the edges already do from the keyboard.
      tabIndex={edge === 'corner' ? -1 : 0}
      onPointerDown={(e) => press(e, edge)}
      onDoubleClick={(e) => restore(e.currentTarget, edge)}
      onKeyDown={(e) => nudge(e, edge)}
    />
  ))
}
