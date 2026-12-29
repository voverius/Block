import { describe, expect, it } from 'vitest'
import { dragWidth, keyWidth } from './resize'

describe('dragWidth', () => {
  it('follows the pointer from the width at drag start', () => {
    expect(dragWidth(120, 500, 530, 56, 480)).toBe(150)
    expect(dragWidth(120, 500, 480, 56, 480)).toBe(100)
  })

  it('never goes below the minimum or above the maximum', () => {
    expect(dragWidth(120, 500, 300, 56, 480)).toBe(56)
    expect(dragWidth(120, 500, 1200, 56, 480)).toBe(480)
  })

  it('rounds to whole pixels', () => {
    expect(dragWidth(120, 500, 510.6, 56, 480)).toBe(131)
  })
})

describe('keyWidth', () => {
  it('steps 8px with the arrows, 32px with Shift', () => {
    expect(keyWidth(120, 'ArrowRight', false, 56, 480)).toBe(128)
    expect(keyWidth(120, 'ArrowLeft', true, 56, 480)).toBe(88)
  })

  it('clamps and ignores other keys', () => {
    expect(keyWidth(60, 'ArrowLeft', false, 56, 480)).toBe(56)
    expect(keyWidth(120, 'Enter', false, 56, 480)).toBeNull()
  })
})
