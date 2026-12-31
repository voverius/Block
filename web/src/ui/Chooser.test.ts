import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.unstubAllGlobals())

const alex = { id: 'alex', name: 'Alex', owner: true }
const kim = { id: 'kim', name: 'Kim', owner: false }

/** What a device that knows Sam shows. */
async function shown(people: (typeof alex)[]) {
  const sam = JSON.stringify({ id: 'sam', name: 'Sam', owner: false })
  vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'block.person' ? sam : null) })
  vi.resetModules()
  const { Chooser } = await import('./Chooser')
  const html = renderToStaticMarkup(createElement(Chooser, { people }))
  // The letter of an avatar is not read out.
  const read = html.replace(/<span class="who-av[^>]*aria-hidden.*?<\/span>/g, '')
  const buttons = [...read.matchAll(/<button[^>]*>(.*?)<\/button>/g)]
  return { html, buttons: buttons.map((m) => m[1]!.replace(/<[^>]*>/g, '')) }
}

it.each([
  ['everyone', [alex, kim], ['Alex', 'Kim']],
  ['the one who is left', [alex], ['Alex']],
  ['an owner without a name', [], ['The owner']],
])('offers %s to the device of someone who is gone', async (_, people, buttons) => {
  const page = await shown(people)
  expect(page.buttons).toEqual(buttons)
  expect(page.html).toContain('Sam is no longer on this server.')
})

it('does not call someone gone who was added again under a new id', async () => {
  const page = await shown([alex, { id: 'sam2', name: 'Sam', owner: false }])
  expect(page.buttons).toEqual(['Alex', 'Sam'])
  expect(page.html).not.toContain('no longer')
})
