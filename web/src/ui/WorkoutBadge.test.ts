import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { WorkoutBadge } from './WorkoutBadge'

const html = (props: Parameters<typeof WorkoutBadge>[0]) =>
  renderToStaticMarkup(createElement(WorkoutBadge, props))

it('always shows the word of a group', () => {
  expect(html({ group: 'Full body' })).toContain('wb-full')
  expect(html({ group: 'Full body' })).toContain('>Full</span>')
  expect(html({ group: 'Push', compact: true })).toContain('wb-push wb-compact')
  expect(html({ group: 'Arms' })).toContain('wb-own')
})

it('names a cardio kind in words', () => {
  expect(html({ cardio: 'trail_run' })).toContain('>Trail run</span>')
  expect(html({ cardio: 'spin', compact: true })).toContain('>Spin</span>')
})

it('gives legs an icon of its own, not the running one', () => {
  const icon = (badge: string) => badge.slice(badge.indexOf('<svg'), badge.indexOf('</svg>'))
  expect(icon(html({ group: 'Legs' }))).not.toBe(icon(html({ cardio: 'running' })))
})

it('says the given word in place of the kind, with the icon of the kind', () => {
  const out = html({ cardio: 'running', word: 'Cardio', compact: true })
  expect(out).toContain('>Cardio</span>')
  expect(out).toContain('wb-cardio wb-compact')
  expect(out).toContain('<svg')
})
