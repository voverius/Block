/**
 * Fetching drawings ahead: what is fetched is kept by the browser and the service worker, so a list,
 * the next group or the gym without signal has it at once.
 */
import type { Accent } from './accent'
import { drawingSrc, type DrawingSize } from './drawingUrls'

interface How {
  accent: Accent
  size: DrawingSize
  /** A few at a time, one unless told, so it stays out of the way. */
  atOnce?: number
  stopped?: () => boolean
}

export async function prefetch(
  urls: (string | null)[],
  { accent, size, atOnce = 1, stopped = () => false }: How,
  get: (address: string) => Promise<Response> = (address) => fetch(address),
) {
  const ours = urls.flatMap((url) => (url && drawingSrc(url, accent, size)) || [])
  const queue = [...new Set(ours)]
  const next = async () => {
    while (queue.length && !stopped()) {
      // read to the end; without signal there is simply nothing to keep
      await get(queue.shift()!)
        .then((response) => response.blob())
        .catch(() => null)
    }
  }
  await Promise.all(Array.from({ length: atOnce }, next))
}

/**
 * Waits until the service worker has the page, so what is fetched ahead is kept; on a first visit
 * that is after it has installed.
 */
export async function kept() {
  const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker
  if (!sw) return
  await sw.ready
  if (sw.controller) return
  await new Promise<void>((done) => {
    sw.addEventListener('controllerchange', () => done(), { once: true })
  })
}
