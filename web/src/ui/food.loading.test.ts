import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Food } from './Food'

/** The table the screen is still reading; every other one has arrived. */
let reading = ''

const rows: Record<string, unknown[]> = {
  recipes: [{ id: 'r1', title: 'Ramen', portions: 2, tags: [], deleted_at: null }],
  recipe_ingredients: [
    { id: 'i1', recipe_id: 'r1', name: 'Noodles', amount: 200, unit: 'g', deleted_at: null },
  ],
}

vi.mock('../lib/sharedLive', async (original) => ({
  ...(await original<typeof import('../lib/sharedLive')>()),
  useTable: (name: string) => (name === reading ? [] : (rows[name] ?? [])),
  useShared: (key: string, _: unknown, initial: unknown) => {
    const name = key.split(':')[1]!
    return name === reading ? initial : (rows[name] ?? [])
  },
}))

vi.mock('../data/settings', () => ({
  useSettings: () => ({ weekStart: 1 }),
  saveSettings: vi.fn(),
}))

vi.mock('./room', () => ({
  useColumns: () => 1,
  useWidth: () => 0,
  useStepBack: () => undefined,
}))

const edit = () => renderToStaticMarkup(createElement(Food, { page: 'edit', id: 'r1' }))

describe('a food page before its data has arrived', () => {
  it('shows no form while the ingredients are still being read', () => {
    reading = 'recipe_ingredients'
    expect(edit()).not.toContain('Save')
  })

  it('shows the form with its ingredients once everything is read', () => {
    reading = ''
    expect(edit()).toContain('Amount of Noodles')
  })
})
