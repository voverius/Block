import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Dots } from './dots'

const html = (count: number) =>
  renderToStaticMarkup(createElement(Dots, { count, at: 0, onPick: () => {}, name: 'Lift' }))
const finger = (matches: boolean) => vi.stubGlobal('matchMedia', () => ({ matches }))

describe('carousel dots', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('are not tap targets under a finger when too many to fit at 44px', () => {
    finger(true)
    expect(html(10)).not.toContain('<button')
    expect(html(10)).toContain('Lift 1 of 10')
    expect(html(5).match(/<button/g)).toHaveLength(5)
  })
  it('stay buttons under a mouse', () => {
    finger(false)
    expect(html(10).match(/<button/g)).toHaveLength(10)
  })
})
