import { useEffect, useState } from 'react'

interface Tip {
  text: string
  left: number
  top: number
  /** To the right of it, for the rail, where what lies below is the next page. */
  beside: boolean
}

/**
 * A block that already shows its whole name and both times has nothing to add in a tooltip, nor
 * has a place in the rail whose name fits.
 */
const saysItAll = (t: HTMLElement) => {
  const inRail = t.matches('.rail-title') ? t : t.querySelector<HTMLElement>('.rail-name')
  if (inRail) return inRail.scrollWidth <= inRail.clientWidth
  if (!t.matches('.blk.mode-two')) return false
  const name = t.querySelector<HTMLElement>('.blk-label')
  return (
    !!name && name.scrollWidth <= name.clientWidth + 1 && name.scrollHeight <= name.clientHeight + 1
  )
}

/**
 * ClickUp-style dark tooltips for every element with a `title`: the native tooltip is held back
 * while the pointer is over the element and a styled one shows under it after a short delay.
 */
export function Tooltips() {
  const [tip, setTip] = useState<Tip | null>(null)
  useEffect(() => {
    let el: HTMLElement | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    // Where the pointer went down, and where a drag (a move, a resize) ended: what lies under
    // it then gets no tooltip until the pointer has really gone somewhere else.
    let down: { x: number; y: number } | null = null
    let dropped: { x: number; y: number } | null = null
    const far = (a: { x: number; y: number }, e: PointerEvent, px: number) =>
      Math.abs(a.x - e.clientX) > px || Math.abs(a.y - e.clientY) > px
    const restore = () => {
      clearTimeout(timer)
      if (el?.dataset.tip !== undefined) {
        el.setAttribute('title', el.dataset.tip)
        delete el.dataset.tip
      }
      el = null
      setTip(null)
    }
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      if (el && !el.isConnected) restore()
      const t = (e.target as Element | null)?.closest?.<HTMLElement>('[title]')
      if (!t || t === el || e.buttons) return
      if (dropped && !far(dropped, e, 24)) return
      dropped = null
      restore()
      if (saysItAll(t)) return
      const text = t.getAttribute('title')
      if (!text) return
      el = t
      t.dataset.tip = text
      t.removeAttribute('title')
      timer = setTimeout(() => {
        if (!t.isConnected) return
        const r = t.getBoundingClientRect()
        if (t.closest('.rail')) {
          return setTip({ text, left: r.right + 8, top: r.top + r.height / 2, beside: true })
        }
        const left = Math.max(8, Math.min(r.left + r.width / 2, window.innerWidth - 8))
        const below = r.bottom + 6
        setTip({
          text,
          left,
          top: below + 28 > window.innerHeight ? r.top - 30 : below,
          beside: false,
        })
      }, 350)
    }
    const out = (e: PointerEvent) => {
      if (el && !el.contains(e.relatedTarget as Node | null)) restore()
    }
    const press = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY }
      restore()
    }
    const release = (e: PointerEvent) => {
      if (down && far(down, e, 3)) dropped = { x: e.clientX, y: e.clientY }
      down = null
    }
    document.addEventListener('pointerover', over)
    document.addEventListener('pointerout', out)
    document.addEventListener('pointerdown', press, true)
    document.addEventListener('pointerup', release, true)
    document.addEventListener('keydown', restore, true)
    document.addEventListener('scroll', restore, true)
    return () => {
      restore()
      document.removeEventListener('pointerover', over)
      document.removeEventListener('pointerout', out)
      document.removeEventListener('pointerdown', press, true)
      document.removeEventListener('pointerup', release, true)
      document.removeEventListener('keydown', restore, true)
      document.removeEventListener('scroll', restore, true)
    }
  }, [])
  if (!tip) return null
  return (
    <div
      className={`tooltip${tip.beside ? ' beside' : ''}`}
      role="tooltip"
      style={{ left: tip.left, top: tip.top }}
    >
      {tip.text}
    </div>
  )
}
