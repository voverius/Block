import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { CardHead } from './CardHead'
import { Why } from './Why'

it('renders its own button around what is asked about', () => {
  const html = renderToStaticMarkup(
    createElement(Why, {
      title: 'Sport',
      label: 'Why 170',
      className: 'mine',
      lines: [{ label: 'Push', value: '340 burnt' }],
      result: { label: 'Half counts', value: '170' },
      children: '+170 kcal',
    }),
  )
  expect(html).toMatch(/^<button type="button" class="why mine"/)
  expect(html).toContain('aria-label="Why 170"')
  expect(html).toContain('aria-expanded="false"')
  expect(html).toContain('+170 kcal</button>')
})

it('gives a card one head: icon, title and at most one figure', () => {
  const head = (right?: string) =>
    renderToStaticMarkup(
      createElement(CardHead, { icon: 'i', title: 'Food', tone: '#d9c874', right }),
    )
  expect(head('1,200')).toContain('<h2 class="card-head-title">Food</h2>')
  expect(head('1,200')).toContain('card-head-right')
  expect(head()).not.toContain('card-head-right')
})
