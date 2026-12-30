import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

/** Runs the worker's script over a phone that shows `notices`. */
function phone() {
  let notices: { tag: string; title: string; close: () => void }[] = []
  const on: Record<string, (e: object) => void> = {}
  const setAppBadge = vi.fn(() => Promise.resolve())
  const self = {
    addEventListener: (name: string, f: (e: object) => void) => (on[name] = f),
    navigator: { setAppBadge },
    registration: {
      getNotifications: () => Promise.resolve([...notices]),
      showNotification: (title: string, { tag }: { tag: string }) => {
        notices = notices.filter((n) => n.tag !== tag)
        const notice = { tag, title, close: () => (notices = notices.filter((n) => n !== notice)) }
        notices.push(notice)
        return Promise.resolve()
      },
    },
  }
  const script = readFileSync(new URL('../../public/push-sw.js', import.meta.url), 'utf8')
  new Function('self', script)(self)
  return {
    setAppBadge,
    tags: () => notices.map((n) => n.tag),
    async push(message: object) {
      let done: Promise<unknown> = Promise.resolve()
      on.push!({ data: { json: () => message }, waitUntil: (p: Promise<unknown>) => (done = p) })
      await done
    },
  }
}

describe('the push worker', () => {
  it("shows one notice for each question of the Desk and leaves others' alone", async () => {
    const p = phone()
    await p.push({ title: 'Water the plants', tag: 'reminder' })
    await p.push({ title: 'Seeds', tag: 'desk-a', desk: ['desk-a'] })
    await p.push({ title: 'Roses', tag: 'desk-b', desk: ['desk-a', 'desk-b'] })
    expect(p.tags()).toEqual(['reminder', 'desk-a', 'desk-b'])
    expect(p.setAppBadge).toHaveBeenLastCalledWith(2)
    await p.push({ desk: ['desk-b'] })
    expect(p.tags()).toEqual(['reminder', 'desk-b'])
    await p.push({ desk: [] })
    expect(p.tags()).toEqual(['reminder'])
    expect(p.setAppBadge).toHaveBeenLastCalledWith(0)
  })
})
