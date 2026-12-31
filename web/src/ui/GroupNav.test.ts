import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { GroupNav } from './GroupNav'

const groups = [
  { id: 'usual', name: 'Usual', count: 12 },
  { id: 'push', name: 'Push', count: 30, children: [{ id: 'chest', name: 'Chest', count: 9 }] },
]
const html = (value: string) =>
  renderToStaticMarkup(h(GroupNav, { label: 'Kinds', groups, value, onPick: () => {} }))

it('marks the picked one and shows every name with its count', () => {
  const out = html('usual')
  expect(out).toContain('aria-label="Kinds"')
  expect(out).toMatch(/aria-current="true"[^>]*>(<[^>]*>)*Usual/)
  expect(out).toContain('Chest')
  expect(out).toContain('>30<')
})

it('keeps the group of a picked child open for the second row of chips', () => {
  expect(html('chest')).toMatch(/class="gn-group gn-open"/)
  expect(html('usual')).not.toContain('gn-open')
})
