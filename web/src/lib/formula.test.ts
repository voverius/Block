import { describe, expect, it } from 'vitest'
import { evalFormula } from './formula'

describe('evalFormula', () => {
  it('evaluates the Price formula on the own tracked hours', () => {
    expect(evalFormula('ROUND(TASK_TIME_TRACKED_HOURS * 50, 0)', 23.675648)).toBe(1184)
    expect(evalFormula('ROUND(TASK_TIME_TRACKED_HOURS * 50, 0)', 0)).toBe(0)
  })
  it('supports arithmetic, precedence, parentheses and rounding digits', () => {
    expect(evalFormula('1 + 2 * 3', 0)).toBe(7)
    expect(evalFormula('(1 + 2) * 3', 0)).toBe(9)
    expect(evalFormula('-2 + TASK_TIME_TRACKED_HOURS / 4', 10)).toBe(0.5)
    expect(evalFormula('ROUND(TASK_TIME_TRACKED_HOURS, 1)', 1.26)).toBe(1.3)
  })
  it('returns null for anything it does not know', () => {
    expect(evalFormula('IF(TASK_STATUS = "x", 1, 2)', 1)).toBeNull()
    expect(evalFormula('TASK_TIME_ESTIMATE_HOURS * 2', 1)).toBeNull()
    expect(evalFormula('1 +', 1)).toBeNull()
    expect(evalFormula('(1', 1)).toBeNull()
    expect(evalFormula('', 1)).toBeNull()
  })
})
