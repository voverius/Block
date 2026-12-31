import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { SportsTabs, type SportsTab } from './sportsNav'

const bar = (current: SportsTab) => renderToStaticMarkup(createElement(SportsTabs, { current }))
const names = (html: string) =>
  [...html.matchAll(/<button[^>]*>(?:<svg.*?<\/svg>)?([^<]*)<\/button>/g)].map((m) => m[1])
const marked = (html: string) =>
  [...html.matchAll(/<button[^>]*aria-current="(\w+)"[^>]*>(?:<svg.*?<\/svg>)?([^<]*)</g)].map(
    (m) => [m[2], m[1]],
  )

it('shows three groups and no parts on the overview', () => {
  expect(names(bar('overview'))).toEqual(['Overview', 'Food', 'Workouts'])
  expect(marked(bar('overview'))).toEqual([['Overview', 'page']])
})

it('opens the group of the page and marks its part', () => {
  expect(names(bar('meals'))).toEqual(['Overview', 'Food', 'Today', 'Meals', 'Diet', 'Workouts'])
  expect(marked(bar('meals'))).toEqual([
    ['Food', 'true'],
    ['Meals', 'page'],
  ])
  expect(names(bar('history'))).toEqual([
    'Overview',
    'Food',
    'Workouts',
    'Plan',
    'Exercises',
    'History',
  ])
  expect(marked(bar('workouts'))).toEqual([
    ['Workouts', 'true'],
    ['Plan', 'page'],
  ])
})

it('gives each group an icon and only the open one a tray', () => {
  expect(bar('meals').match(/<svg/g)).toHaveLength(3)
  expect(bar('meals').match(/class="sp-parts"/g)).toHaveLength(1)
  expect(bar('overview')).not.toContain('sp-parts')
})
