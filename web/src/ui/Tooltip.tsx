import { useEffect, useState } from 'react'

interface Tip {
  text: string
  left: number
  top: number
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
      const t = (e.target as Element | null)?.closest?.<HTMLElement>('[title]')
      if (!t || t === el) return
      restore()
      const text = t.getAttribute('title')
      if (!text) return
      el = t
      t.dataset.tip = text
      t.removeAttribute('title')
      timer = setTimeout(() => {
        const r = t.getBoundingClientRect()
        const left = Math.max(8, Math.min(r.left + r.width / 2, window.innerWidth - 8))
        const below = r.bottom + 6
        setTip({ text, left, top: below + 28 > window.innerHeight ? r.top - 30 : below })
      }, 350)
    }
    const out = (e: PointerEvent) => {
      if (el && !el.contains(e.relatedTarget as Node | null)) restore()
    }
    document.addEventListener('pointerover', over)
    document.addEventListener('pointerout', out)
    document.addEventListener('pointerdown', restore, true)
    return () => {
      restore()
      document.removeEventListener('pointerover', over)
      document.removeEventListener('pointerout', out)
      document.removeEventListener('pointerdown', restore, true)
    }
  }, [])
  if (!tip) return null
  return (
    <div className="tooltip" role="tooltip" style={{ left: tip.left, top: tip.top }}>
      {tip.text}
    </div>
  )
}
