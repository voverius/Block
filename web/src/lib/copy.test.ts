import { describe, expect, it } from 'vitest'
import { copyText } from './copy'

describe('copying text', () => {
  const fallback = (ok: boolean, log: string[]) => (t: string) => {
    log.push(`fallback:${t}`)
    return ok
  }
  it('uses the Clipboard API when it works', async () => {
    const log: string[] = []
    const clipboard = { writeText: async (t: string) => void log.push(`api:${t}`) }
    expect(await copyText('x', { clipboard, fallback: fallback(true, log) })).toBe(true)
    expect(log).toEqual(['api:x'])
  })
  it('falls back when the API is missing (plain http) or refuses', async () => {
    const log: string[] = []
    expect(await copyText('a', { clipboard: undefined, fallback: fallback(true, log) })).toBe(true)
    const refuses = { writeText: () => Promise.reject(new Error('denied')) }
    expect(await copyText('b', { clipboard: refuses, fallback: fallback(true, log) })).toBe(true)
    expect(log).toEqual(['fallback:a', 'fallback:b'])
  })
  it('reports failure when nothing could copy', async () => {
    const refuses = { writeText: () => Promise.reject(new Error('denied')) }
    expect(await copyText('c', { clipboard: refuses, fallback: () => false })).toBe(false)
  })
})
