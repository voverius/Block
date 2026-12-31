/** An exercise drawing in a box of fixed size: the icon until the picture is there. */
import { useEffect, useState } from 'react'
import { useSettings } from '../data/settings'
import { drawingSrc, type DrawingSize } from '../lib/drawingUrls'
import { Barbell } from './icons'

/** Waits before the next tries of one that failed; after them it waits for the signal. */
const RETRY_MS = [1000, 4000, 15000]

interface Props {
  url: string
  name: string
  /** Shown at 120 CSS px or less: the small picture is enough. */
  thumb?: boolean
  size?: DrawingSize
}

export function Drawing({ url, name, thumb = false, size = thumb ? 's' : 'm' }: Props) {
  const { accent } = useSettings()
  const src = drawingSrc(url, accent, size)
  return (
    <div className="sp-draw">
      <div className="sp-art">
        {src ? <Art key={src} src={src} name={name} /> : <Barbell size={40} />}
      </div>
    </div>
  )
}

function Art({ src, name }: { src: string; name: string }) {
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!failed) return
    const again = () => {
      setFailed(false)
      setTries((n) => n + 1)
    }
    const wait = RETRY_MS[tries]
    const timer = wait === undefined ? undefined : setTimeout(again, wait)
    window.addEventListener('online', again)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('online', again)
    }
  }, [failed, tries])
  return (
    <>
      {!ready && <Barbell size={40} />}
      {/* never `hidden`: a lazy picture without a box is not loaded */}
      <img
        key={tries}
        src={src}
        alt={name}
        loading="lazy"
        draggable={false}
        decoding="async"
        data-ready={ready || undefined}
        onLoad={() => setReady(true)}
        onError={() => setFailed(true)}
      />
    </>
  )
}
