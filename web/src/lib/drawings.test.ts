import { describe, expect, it } from 'vitest'
import { prefetch } from './drawings'
import { DRAWING_URLS, drawingSrc } from './drawingUrls'

const [one, two] = DRAWING_URLS as [string, string]

describe('fetching drawings ahead', () => {
  it('asks Block once for each known one, at the size and accent wanted', async () => {
    const asked: string[] = []
    await prefetch(
      [one, two, one, null, 'https://example.org/a.png'],
      { accent: 'violet', size: 's', atOnce: 3 },
      async (address) => {
        asked.push(address)
        return new Response('x')
      },
    )
    expect(asked.sort()).toEqual([one, two].map((url) => drawingSrc(url, 'violet', 's')!).sort())
  })

  it('goes on past one that fails and stops when told', async () => {
    let asked = 0
    await prefetch([one, two], { accent: 'blue', size: 'm' }, async () => {
      asked++
      throw new Error('offline')
    })
    expect(asked).toBe(2)
    await prefetch([one], { accent: 'blue', size: 'm', stopped: () => true }, async () => {
      asked++
      return new Response('x')
    })
    expect(asked).toBe(2)
  })
})
